/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers
//
// WP04-01 / PF-03 characterization, pinned at Workspace v4 f74cd389 and corrected in WP04-03.
// Tests named CURRENT still describe kept behavior; tests named CORRECTED (PF-03, WP04-03) replace the assertion
// that used to pin a defect (a positive default, the app bonus, a false-high) with the evidence-only expectation.

import {
  computeVitalitySnapshot,
  type VitalityRawSignals,
} from '@/domain/vitality/organization-vitality'

const mockTx = { $executeRaw: jest.fn(), $executeRawUnsafe: jest.fn(), $queryRaw: jest.fn() }
const mockTransaction = jest.fn((fn: (tx: unknown) => unknown, _options?: unknown) => fn(mockTx))
jest.mock('@/infrastructure/db/prisma.client', () => ({
  prisma: { $transaction: (fn: (tx: unknown) => unknown, options?: unknown) => mockTransaction(fn, options) },
}))
// eslint-disable-next-line import/first
import { PostgresOrganizationVitalityReader } from '@/infrastructure/db/vitality/PostgresOrganizationVitalityReader'

// The domain function has no default provenance; the tests state it.
const compute = (raw: VitalityRawSignals, provenance: 'real' | 'synthetic' = 'real') => computeVitalitySnapshot(raw, provenance)

const empty = (): VitalityRawSignals => ({
  finance: { hasData: false, income30dVnd: 0, expense30dVnd: 0, netCashflow30dVnd: 0, postingCount30d: 0, overdueSettlements: 0 },
  people: { hasData: false, activeMembers: 0, totalMembers: 0, linkedAccounts: 0, departmentCount: 0 },
  operations: { hasData: false, totalAssets: 0, assignedAssets: 0, overdueMaintenanceAssets: 0, enabledAppCount: 0, validOpsRecords30d: 0, totalOpsRecords30d: 0 },
  market: { hasData: false, salesCount30d: 0, prevSalesCount30d: 0, customerSessions30d: 0, unattendedHandoffs: 0 },
  governance: { hasData: false, proposalsDecided30d: 0, proposalsApproved30d: 0, pendingProposals: 0, pendingOver24h: 0, medianDecisionHours: null },
})

const withOps = (o: Partial<VitalityRawSignals['operations']>): VitalityRawSignals => {
  const s = empty()
  s.operations = { ...s.operations, hasData: true, ...o }
  return s
}
const ops = (s: VitalityRawSignals) => compute(s).pillars.find((p) => p.key === 'operations')!

describe('Vitality current behavior (PF-03, WP04-01)', () => {
  describe('operations pillar: evidence only, no defaults, no app bonus', () => {
    const evidence = { totalAssets: 1, totalOpsRecords30d: 10, validOpsRecords30d: 10 }

    it('CORRECTED (PF-03, WP04-03): 5 apps, 0 assets, 0 records gives no score (was 95)', () => {
      const p = ops(withOps({ enabledAppCount: 5 }))
      expect(p.score).toBeNull()
      expect(p.status).toBe('no_data')
      expect(p.reasonCode).toBe('no_assets_or_records')
    })

    it('CORRECTED (PF-03, WP04-03): hasData=true with 0 apps, 0 assets, 0 records gives no score (was 80 from compliance 1)', () => {
      const p = ops(withOps({}))
      expect(p.score).toBeNull()
      expect(p.reasonCode).toBe('no_assets_or_records')
    })

    it('CORRECTED (PF-03, WP04-03): partial evidence is insufficient; records that are all invalid still score 50', () => {
      const assetsOnly = ops(withOps({ totalAssets: 1 })) // was 80 from validRate 0.85
      const recordsOnly = ops(withOps({ totalOpsRecords30d: 10, validOpsRecords30d: 10 })) // was 85 from compliance 1
      const allInvalid = ops(withOps({ totalAssets: 1, totalOpsRecords30d: 10, validOpsRecords30d: 0 }))
      expect(assetsOnly.score).toBeNull()
      expect(assetsOnly.reasonCode).toBe('no_records')
      expect(recordsOnly.score).toBeNull()
      expect(recordsOnly.reasonCode).toBe('no_assets')
      expect(allInvalid.score).toBe(50) // kept: compliance 50 + validRate 0, formula unchanged
    })

    it('CORRECTED (PF-03, WP04-03): the enabled-app count adds nothing to the score (was +3 per app, cap 15)', () => {
      const score = (n: number) => ops(withOps({ ...evidence, enabledAppCount: n })).score
      expect([score(0), score(1), score(5), score(50)]).toEqual([85, 85, 85, 85])
    })

    it('CURRENT: overdue maintenance costs 8 points per asset, floor 15', () => {
      expect(ops(withOps({ totalAssets: 10, overdueMaintenanceAssets: 1, validOpsRecords30d: 10, totalOpsRecords30d: 10 })).score).toBe(72) // 0.9*50 + 35 - 8
      expect(ops(withOps({ totalAssets: 1, overdueMaintenanceAssets: 1, totalOpsRecords30d: 5, validOpsRecords30d: 0 })).score).toBe(15)
    })

    it('CURRENT: operations is no_data/null only when hasData=false', () => {
      const p = ops(empty())
      expect(p.score).toBeNull()
      expect(p.status).toBe('no_data')
    })
  })

  describe('weights, thresholds, composite', () => {
    it('CURRENT: weights are finance .30, people .20, operations .20, market .15, governance .15 (sum 1)', () => {
      const w = Object.fromEntries(compute(empty()).pillars.map((p) => [p.key, p.weight]))
      expect(w).toEqual({ finance: 0.3, people: 0.2, operations: 0.2, market: 0.15, governance: 0.15 })
      expect(Object.values(w).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10)
    })

    it('CURRENT: status thresholds are >=75 strong, >=50 watch, else critical (via operations)', () => {
      // validRate=0.5 with 1 asset: 50 + 17.5 = 67.5 -> 68 watch; 0.2: 57 ; 0 -> 50 watch; with 1 overdue -> 15 critical
      const at = (valid: number, overdue = 0) =>
        ops(withOps({ totalAssets: 1, overdueMaintenanceAssets: overdue, totalOpsRecords30d: 10, validOpsRecords30d: valid }))
      expect(at(10).status).toBe('strong') // 85
      expect(at(7).status).toBe('strong') // 50+24.5=74.5 -> 75
      expect(at(7).score).toBe(75)
      expect(at(6).status).toBe('watch') // 71
      expect(at(0).score).toBe(50)
      expect(at(0).status).toBe('watch')
      expect(at(0, 1).status).toBe('critical')
    })

    it('CORRECTED (PF-03, WP04-03): one pillar with evidence publishes no composite and says coverage 1/5', () => {
      const s = withOps({ totalAssets: 1, totalOpsRecords30d: 10, validOpsRecords30d: 10 })
      const off = compute(s)
      expect(ops(s).score).toBe(85)
      expect(off.overallScore).toBeNull() // was the whole composite
      expect(off.isOfficialScore).toBe(false)
      expect(off.dataStatus).toBe('insufficient_evidence')
      expect(off.coverage).toEqual({ measuredPillars: 1, totalPillars: 5, labelVi: '1/5 trụ cột có dữ liệu' })
      expect(off.pillars.filter((p) => p.score === null)).toHaveLength(4)
      expect(off.state).toBe('foundational') // active.length < 2 changes the state
      expect(off.stateLabelVi).toBe('Đang thiết lập nền tảng')
      for (const p of off.pillars) expect(Object.keys(p)).toEqual(expect.arrayContaining(['reasonCode', 'reasonVi', 'dataStatus', 'degradedError']))
    })

    it('CORRECTED (PF-03, WP04-03): with three measured pillars the composite is published, renormalized over them', () => {
      const s = withOps({ totalAssets: 1, totalOpsRecords30d: 10, validOpsRecords30d: 10 })
      s.finance = { hasData: true, income30dVnd: 100, expense30dVnd: 100, netCashflow30dVnd: 0, postingCount30d: 1, overdueSettlements: 0 }
      s.people = { hasData: true, activeMembers: 10, totalMembers: 10, linkedAccounts: 10, departmentCount: 2 }
      const snap = compute(s)
      const [fin, people, opsScore] = [snap.pillars[0].score!, snap.pillars[1].score!, snap.pillars[2].score!]
      expect(snap.overallScore).toBe(Math.round((fin * 0.3 + people * 0.2 + opsScore * 0.2) / 0.7))
      expect(snap.coverage.measuredPillars).toBe(3)
      expect(snap.isOfficialScore).toBe(false)
    })

    it('CURRENT: all five hasData=false gives overallScore null and foundational state', () => {
      const snap = compute(empty())
      expect(snap.overallScore).toBeNull()
      expect(snap.state).toBe('foundational')
    })
  })

  describe('people pillar false-high via htx_memberships fallback', () => {
    it('CORRECTED (PF-03, WP04-03): members with no department evidence give no score (was 94 strong)', () => {
      const s = empty()
      s.people = { hasData: true, activeMembers: 10, totalMembers: 10, linkedAccounts: 10, departmentCount: 0 }
      const p = compute(s).pillars[1]
      expect(p.score).toBeNull()
      expect(p.status).toBe('no_data')
      expect(p.reasonCode).toBe('no_departments')
    })
  })

  describe('other pillar defaults removed (same pattern as operations)', () => {
    it('CORRECTED (PF-03, WP04-03): governance with only a pending proposal gives no score (was 90 from approvalRate 0.75)', () => {
      const s = empty()
      s.governance = { hasData: true, proposalsDecided30d: 0, proposalsApproved30d: 0, pendingProposals: 1, pendingOver24h: 0, medianDecisionHours: null }
      const g = compute(s).pillars[4]
      expect(g.score).toBeNull()
      expect(g.status).toBe('no_data')
      expect(g.reasonCode).toBe('pending_not_decided')
    })

    it('CORRECTED (PF-03, WP04-03): market with only chat sessions gives no score (was 65 from growth -0.2)', () => {
      const s = empty()
      s.market = { hasData: true, salesCount30d: 0, prevSalesCount30d: 0, customerSessions30d: 1, unattendedHandoffs: 0 }
      const m = compute(s).pillars[3]
      expect(m.score).toBeNull()
      expect(m.reasonCode).toBe('no_prior_period')
    })

    it('CORRECTED (PF-03, WP04-03): finance with postings but zero income gives no score (was 79 from marginRatio 0.15)', () => {
      const s = empty()
      s.finance = { hasData: true, income30dVnd: 0, expense30dVnd: 0, netCashflow30dVnd: 0, postingCount30d: 1, overdueSettlements: 0 }
      const f = compute(s).pillars[0]
      expect(f.score).toBeNull()
      expect(f.reasonCode).toBe('no_income')
    })

    it('CURRENT: market with a previous period still scores by its growth', () => {
      const s = empty()
      s.market = { hasData: true, salesCount30d: 6, prevSalesCount30d: 4, customerSessions30d: 0, unattendedHandoffs: 0 }
      expect(compute(s).pillars[3].score).toBe(91) // 68 + clamp(round(22.5)=23)
    })

    it('CURRENT: governance with a decided proposal still scores by its approval rate', () => {
      const s = empty()
      s.governance = { hasData: true, proposalsDecided30d: 4, proposalsApproved30d: 4, pendingProposals: 0, pendingOver24h: 0, medianDecisionHours: null }
      expect(compute(s).pillars[4].score).toBe(95) // 85 + (1-0.5)*20
    })
  })

  describe('hasData source (PostgresOrganizationVitalityReader, mocked tx)', () => {
    // Query order with no plugin tables and no HTX profile: regs, profile, enablements, care, governance.
    const run = async (enabledApps: number) => {
      mockTx.$executeRaw.mockReset()
      mockTx.$queryRaw.mockReset()
      mockTx.$queryRaw
        .mockResolvedValueOnce([{}]) // to_regclass: every plugin table missing
        .mockResolvedValueOnce([]) // core.htx_profiles: none
        .mockResolvedValueOnce([{ cnt: BigInt(enabledApps) }]) // platform.app_enablements
        .mockResolvedValueOnce([{ sessions_30d: 0, unattended: 0 }])
        .mockResolvedValueOnce([{ decided_30d: 0, approved_30d: 0, pending_now: 0, pending_24h: 0, median_hours: null }])
      return new PostgresOrganizationVitalityReader().read('SYNTH-HTX', new Date('2026-12-01T00:00:00Z'))
    }

    it('CORRECTED (PF-03, WP04-03): 5 app_enablements rows alone no longer make operations.hasData true, no score, no composite (was 95)', async () => {
      const raw = await run(5)
      // guards the positional mock order and keeps F3 as it is: the query matches htx_code exactly, '*' rows are not counted
      expect(mockTx.$queryRaw.mock.calls[2][0].join('')).toContain('platform.app_enablements WHERE htx_code =')
      expect(raw.operations).toMatchObject({ hasData: false, totalAssets: 0, totalOpsRecords30d: 0, validOpsRecords30d: 0, enabledAppCount: 5 })
      expect(raw.finance.hasData).toBe(false)
      expect(raw.people.hasData).toBe(false)
      expect(raw.market.hasData).toBe(false)
      expect(raw.governance.hasData).toBe(false)
      const snap = compute(raw)
      expect(snap.pillars[2].score).toBeNull()
      expect(snap.overallScore).toBeNull()
      expect(snap.coverage.measuredPillars).toBe(0)
    })

    it('CURRENT: 0 app_enablements, 0 assets, 0 records gives operations.hasData=false (no_data)', async () => {
      const raw = await run(0)
      expect(raw.operations.hasData).toBe(false)
      expect(compute(raw).overallScore).toBeNull()
    })

    it('CORRECTED (PF-03, WP04-03): an HTX with a profile but no HRM data gets no membership fallback, so people stays no_data (was 94)', async () => {
      mockTx.$executeRaw.mockReset()
      mockTx.$queryRaw.mockReset()
      mockTx.$queryRaw
        .mockResolvedValueOnce([{}]) // to_regclass: every plugin table missing
        .mockResolvedValueOnce([{ id: 'profile-1' }]) // core.htx_profiles: one
        .mockResolvedValueOnce([{ cnt: BigInt(0) }]) // platform.app_enablements
        .mockResolvedValueOnce([{ sessions_30d: 0, unattended: 0 }])
        .mockResolvedValueOnce([{ decided_30d: 0, approved_30d: 0, pending_now: 0, pending_24h: 0, median_hours: null }])
      const raw = await new PostgresOrganizationVitalityReader().read('SYNTH-HTX', new Date('2026-12-01T00:00:00Z'))
      expect(mockTx.$queryRaw).toHaveBeenCalledTimes(5) // no core.htx_memberships query in between
      expect(mockTx.$queryRaw.mock.calls.map((c) => c[0].join('')).join('\n')).not.toContain('htx_memberships')
      expect(raw.people).toMatchObject({ hasData: false, totalMembers: 0, activeMembers: 0, linkedAccounts: 0 })
      expect(compute(raw).pillars[1].reasonCode).toBe('no_members')
    })

    // Source isolation (WP04-02 section 3): one failing pillar source degrades only that pillar.
    const regsWith = { has_hrm_employees: true, has_erp_assets: true }
    const savepoints = () => mockTx.$executeRawUnsafe.mock.calls.map((c) => c[0] as string)
    const resetMocks = () => {
      mockTx.$executeRaw.mockReset()
      mockTx.$executeRawUnsafe.mockReset()
      mockTx.$queryRaw.mockReset()
    }

    it('a failing people query makes only people source_error; the next query (assets) still runs and the rest score as before', async () => {
      resetMocks()
      mockTx.$queryRaw
        .mockResolvedValueOnce([regsWith]) // to_regclass
        .mockResolvedValueOnce([]) // profile
        .mockRejectedValueOnce(new Error('relation app_org_hrm.employees does not exist')) // hrm employees FAILS
        .mockResolvedValueOnce([{ total: 3, assigned: 1, overdue: 0 }]) // erp assets: must still run
        .mockResolvedValueOnce([{ cnt: 2 }]) // enablements
        .mockResolvedValueOnce([{ sessions_30d: 0, unattended: 0 }])
        .mockResolvedValueOnce([{ decided_30d: 4, approved_30d: 4, pending_now: 0, pending_24h: 0, median_hours: 3 }])
      const raw = await new PostgresOrganizationVitalityReader().read('SYNTH-HTX', new Date('2026-12-01T00:00:00Z'))
      expect(mockTx.$queryRaw).toHaveBeenCalledTimes(7) // nothing after the failure was skipped
      expect(mockTx.$queryRaw.mock.calls[3][0].join('')).toContain('app_org_erp.fixed_assets')
      // the rollback happens right after the failure and before the next pillar's savepoint
      const order = savepoints()
      expect(order).toContain('ROLLBACK TO SAVEPOINT vitality_people')
      expect(order.indexOf('ROLLBACK TO SAVEPOINT vitality_people')).toBeLessThan(order.indexOf('SAVEPOINT vitality_operations'))
      const snap = compute(raw)
      expect(snap.pillars[1]).toMatchObject({ status: 'no_data', score: null, reasonCode: 'source_error', degradedError: true })
      expect(raw.operations).toMatchObject({ totalAssets: 3, enabledAppCount: 2 })
      expect(snap.pillars[2].reasonCode).toBe('no_records') // assets but no records: insufficient, not an error
      expect(snap.pillars[2].degradedError).toBe(false)
      expect(snap.pillars[4]).toMatchObject({ reasonCode: null, degradedError: false })
      expect(snap.pillars[4].score).not.toBeNull()
    })

    it('a failing governance query degrades governance only', async () => {
      resetMocks()
      mockTx.$queryRaw
        .mockResolvedValueOnce([{}])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ cnt: 0 }])
        .mockResolvedValueOnce([{ sessions_30d: 2, unattended: 0 }])
        .mockRejectedValueOnce(new Error('canceling statement due to statement timeout'))
      const raw = await new PostgresOrganizationVitalityReader().read('SYNTH-HTX', new Date('2026-12-01T00:00:00Z'))
      const snap = compute(raw)
      expect(snap.pillars[4]).toMatchObject({ score: null, reasonCode: 'source_error', degradedError: true })
      expect(raw.market).toMatchObject({ hasData: true, customerSessions30d: 2 })
      expect(snap.pillars.filter((p) => p.degradedError)).toHaveLength(1)
    })

    it('every pillar opens and releases its own savepoint inside the one tenant-scoped transaction', async () => {
      await run(0)
      expect(mockTx.$executeRaw).toHaveBeenCalledTimes(1) // dxos.htx_code set once, before any savepoint
      const calls = savepoints()
      for (const name of ['finance', 'people', 'operations', 'market', 'governance']) {
        expect(calls).toContain(`SAVEPOINT vitality_${name}`)
        expect(calls).toContain(`RELEASE SAVEPOINT vitality_${name}`)
      }
    })

    it('a failing profile lookup is not isolated: the whole read rejects (the service answers unavailable)', async () => {
      resetMocks()
      mockTx.$queryRaw.mockResolvedValueOnce([{}]).mockRejectedValueOnce(new Error('connection lost'))
      await expect(new PostgresOrganizationVitalityReader().read('SYNTH-HTX')).rejects.toThrow('connection lost')
    })

    it('sets a 2 s statement timeout right after the tenant setting and before any savepoint, and gives the transaction a 15 s timeout', async () => {
      mockTransaction.mockClear()
      await run(0)
      expect(mockTransaction.mock.calls[0][1]).toEqual({ timeout: 15_000 })
      const calls = savepoints()
      expect(calls[0]).toBe("SET LOCAL statement_timeout = '2s'")
      expect(calls.indexOf("SET LOCAL statement_timeout = '2s'")).toBeLessThan(calls.indexOf('SAVEPOINT vitality_finance'))
    })

    it('a statement-timeout error on one pillar leaves the others scored and later queries still run', async () => {
      resetMocks()
      const timeout = Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' })
      mockTx.$queryRaw
        .mockResolvedValueOnce([{ has_hrm_employees: true }])
        .mockResolvedValueOnce([])
        .mockRejectedValueOnce(timeout) // hrm employees time out
        .mockResolvedValueOnce([{ cnt: 1 }])
        .mockResolvedValueOnce([{ sessions_30d: 1, unattended: 0 }])
        .mockResolvedValueOnce([{ decided_30d: 4, approved_30d: 4, pending_now: 0, pending_24h: 0, median_hours: 3 }])
      const snap = compute(await new PostgresOrganizationVitalityReader().read('SYNTH-HTX', new Date('2026-12-01T00:00:00Z')))
      expect(mockTx.$queryRaw).toHaveBeenCalledTimes(6)
      expect(snap.pillars[1]).toMatchObject({ reasonCode: 'source_error', degradedError: true })
      expect(snap.pillars[4].score).not.toBeNull()
      expect(snap.pillars.filter((p) => p.degradedError)).toHaveLength(1)
      expect(savepoints()).toContain('ROLLBACK TO SAVEPOINT vitality_people')
    })

    it('a failing ROLLBACK TO SAVEPOINT makes the whole read fail (the service then answers unavailable)', async () => {
      resetMocks()
      mockTx.$executeRawUnsafe.mockImplementation(async (sql: string) => {
        if (sql.startsWith('ROLLBACK TO SAVEPOINT')) throw new Error('current transaction is aborted')
      })
      mockTx.$queryRaw
        .mockResolvedValueOnce([{}])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ cnt: 0 }])
        .mockResolvedValueOnce([{ sessions_30d: 0, unattended: 0 }])
        .mockRejectedValueOnce(new Error('canceling statement due to statement timeout')) // governance
      await expect(new PostgresOrganizationVitalityReader().read('SYNTH-HTX')).rejects.toThrow('current transaction is aborted')
    })

    it('CURRENT: the reader sets the tenant GUC (dxos.htx_code) before reading', async () => {
      await run(0)
      expect(mockTx.$executeRaw).toHaveBeenCalledTimes(1)
      const call = mockTx.$executeRaw.mock.calls[0]
      expect(call[0].join('')).toContain('dxos.htx_code')
      expect(call[1]).toBe('SYNTH-HTX')
    })
  })
})
