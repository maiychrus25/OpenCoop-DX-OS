// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { prisma } from '@/infrastructure/db/prisma.client'
import { PrismaHpdiSource } from '@/infrastructure/db/hpdi/PrismaHpdiSource'
import { PrismaImprovementStatsReader } from '@/infrastructure/db/agent/PrismaImprovementStatsReader'

jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), error: jest.fn() } }))
jest.mock('@/infrastructure/db/agent/PrismaAutopilotRepository', () => ({
  PrismaAutopilotRepository: class { async matchRates() { return [] } },
}))
jest.mock('@/infrastructure/db/prisma.client', () => ({
  prisma: new Proxy({ $queryRaw: jest.fn() }, { get: (t: Record<string, unknown>, k: string) => t[k] ?? { count: jest.fn(async () => 0) } }),
}))
jest.mock('@/infrastructure/db/weighing/PrismaFreshLeafTicketRepository', () => ({ PrismaFreshLeafTicketRepository: jest.fn() }))
jest.mock('@/infrastructure/db/ledger/PrismaSettlementRepository', () => ({ PrismaSettlementRepository: jest.fn() }))

const KINDS = ['ledger.adjust', 'settlement.payout', 'ticket.void']
// The list the readers bind: the money requests plus the private staff.task.self (WP06-02) and staff.task.verify (WP18-02), which no AI number counts either.
const EXCLUDED = [...KINDS, 'staff.task.self', 'staff.task.verify'].sort()
const sqlOf = (call: unknown[]) => (call[0] as string[]).join('?')
const queryRaw = prisma.$queryRaw as jest.Mock

// The human money requests are two people deciding, not an AI output: the AI numbers leave them out, by kind.
describe('the readers of AI numbers leave the human money requests out', () => {
  beforeEach(() => {
    queryRaw.mockReset()
    queryRaw.mockResolvedValue([{ decided: 0, approved: 0, total: 0, passed: 0, equipped: 0, fresh: 0, median: null }])
  })

  it('HPDI I (the approval share) filters by kind', async () => {
    await new PrismaHpdiSource().load('htx-1', 'TC', new Date('2026-11-29T03:00:00Z'))
    const call = queryRaw.mock.calls.find((c) => sqlOf(c).includes('platform.agent_proposals'))!
    expect(sqlOf(call)).toContain('kind <> ALL(')
    const kinds = call.slice(1).find((v: unknown) => Array.isArray(v)) as string[]
    expect([...kinds].sort()).toEqual(EXCLUDED)
  })

  it('A10 per-kind rates and the overall wait filter by kind', async () => {
    const reader = new PrismaImprovementStatsReader()
    await reader.proposalStats('TC', new Date('2026-11-01T00:00:00Z'))
    await reader.overallMedianWaitHours('TC', new Date('2026-11-01T00:00:00Z'))
    expect(queryRaw).toHaveBeenCalledTimes(2)
    for (const call of queryRaw.mock.calls) {
      expect(sqlOf(call)).toContain('kind <> ALL(')
      const kinds = call.slice(1).find((v: unknown) => Array.isArray(v)) as string[]
      expect([...kinds].sort()).toEqual(EXCLUDED)
    }
  })
})
