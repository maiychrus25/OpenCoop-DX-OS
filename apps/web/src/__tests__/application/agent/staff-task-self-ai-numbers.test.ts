/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// R1: a staff.task.self proposal (a person's own note turned into their own task) is in no AI number. No database: the prisma client is a recorder.
const queryRaw = jest.fn()
jest.mock('@/infrastructure/db/prisma.client', () => ({
  prisma: {
    $queryRaw: (...args: unknown[]) => queryRaw(...args),
    htxProfile: { findUnique: jest.fn(async () => ({ htx_code: 'TC' })) },
    journalEntry: { count: jest.fn(async () => 0) },
    freshLeafTicket: { count: jest.fn(async () => 0) },
    household: { count: jest.fn(async () => 0) },
    processingBatch: { count: jest.fn(async () => 0) },
  },
}))
jest.mock('@/infrastructure/db/agent/PrismaAutopilotRepository', () => ({ PrismaAutopilotRepository: class { matchRates = async () => [] } }))
jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn() } }))

import { ACTION_CATALOG, humanRequestKinds, noAiCountKinds, requesterOnlyKinds } from '@/application/agent/action-catalog'
import { PrismaImprovementStatsReader } from '@/infrastructure/db/agent/PrismaImprovementStatsReader'
import { PrismaHpdiSource } from '@/infrastructure/db/hpdi/PrismaHpdiSource'
import { PrismaMetricSource } from '@/infrastructure/db/metrics/PrismaMetricSource'

const NOW = new Date('2026-12-03T05:00:00Z')

/** The arrays bound into the statements that read platform.agent_proposals. */
function boundKindLists(): string[][] {
  return queryRaw.mock.calls
    .filter(([strings]) => (strings as TemplateStringsArray).join('?').includes('platform.agent_proposals'))
    .map(([, ...values]) => values.filter(Array.isArray).flat() as string[])
}

beforeEach(() => {
  queryRaw.mockReset()
  queryRaw.mockResolvedValue([{ decided: 0, approved: 0, run: 0, ok: 0, total: 0, passed: 0, equipped: 0, fresh: 0, median: null }])
})

describe('the kinds no AI number may count', () => {
  it('are the human-request kinds plus the two private kinds, and nothing else (no number of an existing kind can move)', () => {
    expect([...noAiCountKinds()].sort()).toEqual([...humanRequestKinds(), 'staff.task.self', 'staff.task.verify'].sort())
    expect(requesterOnlyKinds()).toEqual(['staff.task.self', 'staff.task.verify'])
  })

  it('carries the flag on the two private kinds only, and does not make them human requests', () => {
    const flagged = Object.values(ACTION_CATALOG).filter((d) => d.requesterOnly === true).map((d) => d.kind)
    expect(flagged).toEqual(['staff.task.self', 'staff.task.verify'])
    expect(humanRequestKinds()).not.toContain('staff.task.self')
    expect(humanRequestKinds()).not.toContain('staff.task.verify')
  })
})

describe('every reader binds the list that holds staff.task.self', () => {
  it.each([
    ['PrismaMetricSource.humanDecisions', () => new PrismaMetricSource().humanDecisions('p1', NOW, NOW)],
    ['PrismaMetricSource.agentDecisions', () => new PrismaMetricSource().agentDecisions('p1', NOW, NOW)],
    ['PrismaMetricSource.agentExecutions', () => new PrismaMetricSource().agentExecutions('p1', NOW, NOW)],
    ['PrismaHpdiSource.load (the proposal counts)', () => new PrismaHpdiSource().load('p1', 'TC', NOW)],
    ['PrismaImprovementStatsReader.proposalStats', () => new PrismaImprovementStatsReader().proposalStats('TC', NOW)],
    ['PrismaImprovementStatsReader.overallMedianWaitHours', () => new PrismaImprovementStatsReader().overallMedianWaitHours('TC', NOW)],
  ])('%s', async (_name, read) => {
    await read()
    const lists = boundKindLists()
    expect(lists.length).toBeGreaterThan(0)
    for (const list of lists.filter((l) => l.includes('journal.approve') || l.includes('ticket.void'))) {
      expect(list).toContain('staff.task.self')
      expect(list).toContain('staff.task.verify')
    }
    expect(lists.some((l) => l.includes('staff.task.self'))).toBe(true)
    expect(lists.some((l) => l.includes('staff.task.verify'))).toBe(true)
  })
})
