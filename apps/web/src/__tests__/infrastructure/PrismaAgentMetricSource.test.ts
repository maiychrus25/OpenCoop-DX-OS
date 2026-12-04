/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

const queryRaw = jest.fn()
const findUnique = jest.fn()
jest.mock('@/infrastructure/db/prisma.client', () => ({
  prisma: { $queryRaw: (...args: unknown[]) => queryRaw(...args), htxProfile: { findUnique: (...args: unknown[]) => findUnique(...args) } },
}))

import { PrismaMetricSource } from '@/infrastructure/db/metrics/PrismaMetricSource'
import { PrismaImprovementStatsReader } from '@/infrastructure/db/agent/PrismaImprovementStatsReader'

const FROM = new Date('2026-11-01T00:00:00Z')
const TO = new Date('2026-11-29T00:00:00Z')
const sqlOf = (call: unknown[]) => (call[0] as string[]).join('?').replace(/\s+/g, ' ')

describe('PrismaMetricSource: the agent figures (SQL text and parameters, against a fake client; the numbers are proved on Postgres)', () => {
  beforeEach(() => { jest.clearAllMocks(); findUnique.mockResolvedValue({ htx_code: 'TC' }) })

  // Product change that turns this red: a person's draft or an autopilot decision enters the agent approval rate.
  it('agentDecisions counts the agent origin only, a person decided, autopilot and the human-request kinds out', async () => {
    queryRaw.mockResolvedValueOnce([{ decided: 12, approved: 9 }])
    expect(await new PrismaMetricSource().agentDecisions('htx-1', FROM, TO)).toEqual({ decided: 12, approved: 9 })
    const sql = sqlOf(queryRaw.mock.calls[0])
    expect(sql).toContain("origin = 'agent'")
    expect(sql).toContain("decision_channel IS DISTINCT FROM 'autopilot'")
    expect(sql).toContain('kind <> ALL(')
    expect(sql).toContain('htx_code = ?')
    expect(queryRaw.mock.calls[0].slice(1)).toContain('TC')
  })

  // Product change that turns this red: a failed, stale or expired proposal leaves the denominator, or one that is not executed_ok enters the numerator.
  it('agentExecutions counts only executed_ok as a success, and puts failed, stale, expired and bookkeeping in the denominator', async () => {
    queryRaw.mockResolvedValueOnce([{ run: 8, ok: 5 }])
    expect(await new PrismaMetricSource().agentExecutions('htx-1', FROM, TO)).toEqual({ run: 8, ok: 5 })
    const sql = sqlOf(queryRaw.mock.calls[0])
    expect(sql).toContain("count(*) FILTER (WHERE execution_status = 'executed_ok')")
    expect(sql).toContain("execution_status IN ('executed_ok', 'exec_failed', 'stale', 'expired', 'bookkeeping_pending')")
    expect(sql).toContain("origin = 'agent'")
  })

  // Product change that turns this red: an unknown cost is summed as 0 without being counted, or a failed or unverified outcome is counted as achieved.
  it('agentCostAndOutcomes counts unknown-cost runs apart from the sum, and only a verified_achieved executed_ok agent proposal as achieved', async () => {
    queryRaw.mockResolvedValueOnce([{ cost: '2.5000', unknown: 1 }]).mockResolvedValueOnce([{ achieved: 3 }])
    expect(await new PrismaMetricSource().agentCostAndOutcomes('htx-1', 'agent:field-watch', FROM, TO)).toEqual({ costUsd: '2.5000', unknownCostRuns: 1, achieved: 3 })
    const [runs, outcomes] = queryRaw.mock.calls.map(sqlOf)
    expect(runs).toContain("cost_status = 'unknown' AND cost_estimate IS NULL")
    expect(runs).toContain("status <> 'running'")
    expect(outcomes).toContain("p.outcome_status = 'verified_achieved'")
    expect(outcomes).toContain("p.execution_status = 'executed_ok'")
    expect(outcomes).toContain("p.origin = 'agent'")
    // Windowed by the latest verdict of a linked improvement of the same cooperative, counted once (EXISTS), not by the execution time.
    expect(outcomes).toContain('EXISTS ( SELECT 1 FROM platform.improvements i WHERE i.htx_code = p.htx_code AND i.proposal_id = p.id')
    expect(outcomes).toContain("COALESCE((i.effect->'after_4w'->>'at')::timestamptz, (i.effect->'after_2w'->>'at')::timestamptz) >= ?")
    expect(outcomes).toContain("COALESCE((i.effect->'after_4w'->>'at')::timestamptz, (i.effect->'after_2w'->>'at')::timestamptz) < ?")
    expect(outcomes).not.toContain('executed_at')
    // The agent name is a bound parameter, never spliced into the text.
    expect(queryRaw.mock.calls[0].slice(1)).toContain('field-watch')
    expect(runs).not.toContain('field-watch')
  })

  it('the cooperative scope binds no agent name, and an unknown cooperative reads nothing', async () => {
    queryRaw.mockResolvedValueOnce([{ cost: '0.0000', unknown: 0 }]).mockResolvedValueOnce([{ achieved: 0 }])
    await new PrismaMetricSource().agentCostAndOutcomes('htx-1', 'htx', FROM, TO)
    expect(queryRaw.mock.calls[0].slice(1)).toEqual(['TC', FROM, TO, null, null])
    expect(queryRaw.mock.calls[1].slice(1)).toEqual(['TC', FROM, TO, null, null])
    findUnique.mockResolvedValue(null)
    const source = new PrismaMetricSource()
    expect(await source.agentDecisions('nobody', FROM, TO)).toEqual({ decided: 0, approved: 0 })
    expect(await source.agentExecutions('nobody', FROM, TO)).toEqual({ run: 0, ok: 0 })
    expect(await source.agentCostAndOutcomes('nobody', 'htx', FROM, TO)).toEqual({ costUsd: '0.0000', unknownCostRuns: 0, achieved: 0 })
  })
})

describe('PrismaImprovementStatsReader (A10): its SQL is pinned as it is today', () => {
  beforeEach(() => { jest.clearAllMocks() })

  // Product change that turns this red: the A10 reader (or journalReview) gains an origin filter. Ruling 63 and PO decision 2026-12-04 item 11:
  // no number A10 relies on changes before the Product Owner approves the reconciliation report.
  it('proposalStats, overallMedianWaitHours and journalReview read proposals of every origin: no origin filter in any of them', async () => {
    queryRaw.mockResolvedValue([])
    const reader = new PrismaImprovementStatsReader()
    await reader.proposalStats('TC', FROM)
    await reader.overallMedianWaitHours('TC', FROM)
    await reader.journalReview('TC', FROM)
    const sqls = queryRaw.mock.calls.map(sqlOf)
    expect(sqls).toHaveLength(3)
    for (const sql of sqls) expect(sql).not.toMatch(/origin/i)
    expect(sqls[0]).toContain("count(*) FILTER (WHERE status IN ('approved', 'sent_to_staff_app', 'executed', 'failed'))")
    expect(sqls[0]).toContain('WHERE htx_code = ? AND created_at >= ? AND kind <> ALL(')
    expect(sqls[1]).toContain('WHERE htx_code = ? AND created_at >= ? AND decided_at IS NOT NULL AND kind <> ALL(')
    expect(sqls[2]).toContain("kind IN ('journal.approve', 'journal.reject') AND decided_at IS NOT NULL")
  })
})
