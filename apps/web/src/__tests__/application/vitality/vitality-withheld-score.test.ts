/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers
//
// WP04-03: a score the engine withheld never reaches the language model, the input hash or the stored proposal,
// and a source failure is an explicit `unavailable` result, not "nothing".

import { GenerateVitalityStrategyUseCase } from '@/application/vitality/GenerateVitalityStrategyUseCase'
import { strategyPlanValues } from '@/application/agent/actions/strategy-evidence'
import type { StrategyPlan } from '@/domain/agent/strategy'
import { computeVitalitySnapshot, isVitalityUnavailable, type VitalityRawSignals } from '@/domain/vitality/organization-vitality'
import { VitalityLlmAdapter } from '@/infrastructure/ai/VitalityLlmAdapter'

const mockRead = jest.fn()
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))
jest.mock('@/infrastructure/db/prisma.client', () => ({
  prisma: { htxProfile: { findUnique: async () => ({ name: 'HTX thử' }) }, $queryRaw: async () => [] },
}))
jest.mock('@/infrastructure/db/agent/PrismaStrategyPlanRepository', () => ({
  PrismaStrategyPlanRepository: class {
    adoptedFor = async () => null
  },
}))
jest.mock('@/infrastructure/db/vitality/PostgresOrganizationVitalityReader', () => ({
  PostgresOrganizationVitalityReader: class {
    read = (...args: unknown[]) => mockRead(...args)
  },
}))
// eslint-disable-next-line import/first
import { loadOrganizationVitality } from '@/infrastructure/db/vitality/vitality-services'

const compute = (raw: VitalityRawSignals) => computeVitalitySnapshot(raw, 'real')

const fiveEvidence = (): VitalityRawSignals => ({
  finance: { hasData: true, income30dVnd: 465_000_000, expense30dVnd: 289_000_000, netCashflow30dVnd: 176_000_000, postingCount30d: 12, overdueSettlements: 0 },
  people: { hasData: true, activeMembers: 8, totalMembers: 8, linkedAccounts: 6, departmentCount: 4 },
  operations: { hasData: true, totalAssets: 6, assignedAssets: 5, overdueMaintenanceAssets: 0, enabledAppCount: 5, validOpsRecords30d: 10, totalOpsRecords30d: 10 },
  market: { hasData: true, salesCount30d: 8, prevSalesCount30d: 6, customerSessions30d: 4, unattendedHandoffs: 0 },
  governance: { hasData: true, proposalsDecided30d: 10, proposalsApproved30d: 9, pendingProposals: 1, pendingOver24h: 0, medianDecisionHours: 4 },
})

/** Two pillars with evidence (finance, people); operations has apps only; the rest is empty. */
const thinEvidence = (): VitalityRawSignals => {
  const s = fiveEvidence()
  s.operations = { ...s.operations, totalAssets: 0, validOpsRecords30d: 0, totalOpsRecords30d: 0 }
  s.market.hasData = false
  s.governance.hasData = false
  return s
}

const envKeys = ['DXOS_VITALITY_API_KEY', 'ANTHROPIC_API_KEY', 'DXOS_DEPLOYMENT'] as const
const savedEnv: Record<string, string | undefined> = {}
beforeEach(() => {
  for (const k of envKeys) savedEnv[k] = process.env[k]
  mockRead.mockReset()
})
afterEach(() => {
  for (const k of envKeys) {
    if (savedEnv[k] === undefined) delete process.env[k]
    else process.env[k] = savedEnv[k]
  }
})

async function modelPayload(snapshot: ReturnType<typeof computeVitalitySnapshot>): Promise<Record<string, unknown>> {
  process.env.DXOS_VITALITY_API_KEY = 'test-key'
  let sent = ''
  const fetchImpl = (async (_url: unknown, init?: { body?: string }) => {
    sent = String(init?.body ?? '')
    return { ok: false } as Response
  }) as unknown as typeof fetch
  await new VitalityLlmAdapter(fetchImpl).synthesize('HTX thử', '2026-Q4', snapshot)
  const message = JSON.parse(sent).messages[0].content as string
  return JSON.parse(message) as Record<string, unknown>
}

describe('VitalityLlmAdapter: the model never sees a withheld score', () => {
  it('sends no overall_score key and null pillars as no_data with their reason (never 0) when the composite is withheld', async () => {
    const snapshot = compute(thinEvidence())
    expect(snapshot.overallScore).toBeNull()
    const payload = await modelPayload(snapshot)
    expect(Object.keys(payload)).not.toContain('overall_score')
    expect(payload.data_status).toBe('insufficient_evidence')
    expect(payload.overall_note).toBe('Chưa đủ dữ liệu vận hành')
    expect(payload.measured_pillars).toBe('2/5')
    const pillars = payload.pillars as Record<string, unknown>[]
    const operations = pillars.find((p) => p.name === 'Vận hành & Tài sản')!
    expect(operations).toMatchObject({ status: 'no_data', reason_code: 'no_assets_or_records', data_status: 'insufficient_evidence' })
    expect(Object.keys(operations)).not.toContain('score')
    for (const p of pillars.filter((x) => x.status === 'no_data')) expect(p.score).toBeUndefined()
  })

  it('sends a source_error pillar as no data with its code, never as a score', async () => {
    const raw = fiveEvidence()
    raw.finance = { ...raw.finance, hasData: false, sourceError: true }
    const payload = await modelPayload(compute(raw))
    const finance = (payload.pillars as Record<string, unknown>[]).find((p) => p.name === 'Tài chính & Dòng tiền')!
    expect(finance).toMatchObject({ status: 'no_data', reason_code: 'source_error' })
    expect(Object.keys(finance)).not.toContain('score')
  })

  it('sends the composite, labelled as not official, only when it was published (five pillars)', async () => {
    const snapshot = compute(fiveEvidence())
    const payload = await modelPayload(snapshot)
    expect(payload.overall_score).toBe(snapshot.overallScore)
    expect(payload.overall_score_note).toBe('không phải điểm chính thức')
    expect(snapshot.overallScore).not.toBeNull()
  })
})

describe('GenerateVitalityStrategyUseCase: a withheld score is not hashed or stored', () => {
  async function run(raw: VitalityRawSignals, modelDiagnosis?: string) {
    const plans = new Map<string, StrategyPlan>()
    let inputHash = ''
    let reasonVi = ''
    const useCase = new GenerateVitalityStrategyUseCase({
      reader: { read: async () => raw },
      plans: {
        insertDraftIfNone: async (input) => {
          const id = '11111111-1111-4111-8111-111111111111'
          plans.set(id, { id, htxCode: input.htxCode, season: input.season, goals: input.goals, priorities: input.priorities, initiatives: input.initiatives, warnings: input.warnings, status: 'draft', proposalId: null, adoptedBy: null, adoptedAt: null, runId: input.runId, createdAt: new Date('2026-12-02T10:00:00Z') })
          return { id }
        },
        findById: async (_h, id) => plans.get(id) ?? null,
        linkProposal: async () => {},
        remove: async () => {},
        adoptedFor: async () => null,
      },
      proposals: {
        create: async (record) => {
          reasonVi = (record as unknown as { reasonVi: string }).reasonVi
          return { id: '22222222-2222-4222-8222-222222222222' }
        },
        createdSince: async () => false,
      },
      runs: {
        start: async (input) => {
          inputHash = (input as unknown as { inputHash: string }).inputHash
          return { id: '33333333-3333-4333-8333-333333333333', correlationId: '44444444-4444-4444-8444-444444444444' }
        },
        finish: async () => 'finished' as const,
      },
      advisor: {
        synthesize: async (_o, _s, snapshot) => ({
          diagnosisVi: modelDiagnosis ?? snapshot.diagnosisVi, goals: [], priorities: ['p'], initiatives: [], warnings: [],
          provider: 'rules', model: 'vitality-rules-v1', tokensIn: null, tokensOut: null, externalCalls: 0,
        }),
      },
      findOpenDraft: async () => null,
      supersedeOpenDraft: async () => {},
      loaders: { strategy_plans: async (_h, id) => (plans.get(id) ? strategyPlanValues(plans.get(id)!) : null) },
    })
    const out = await useCase.execute({ htxCode: 'DN', orgName: 'HTX thử', forceRefresh: true, now: new Date('2026-12-02T10:00:00Z') })
    return { inputHash, reasonVi, out }
  }

  it('five measured pillars: the stored reason carries the composite with the not-official label', async () => {
    const full = await run(fiveEvidence())
    expect(full.out.snapshot.overallScore).not.toBeNull()
    expect(full.reasonVi).toContain(`${full.out.snapshot.overallScore}/100, Đo trên 5/5 trụ cột — chưa phải điểm chính thức`)
  })

  it('below three measured pillars: no composite in the stored reason and none in the hash', async () => {
    const thin = await run(thinEvidence())
    const full = await run(fiveEvidence())
    expect(thin.out.snapshot.overallScore).toBeNull()
    expect(thin.out.snapshot.coverage.measuredPillars).toBe(2)
    expect(thin.reasonVi).not.toMatch(/\/100/)
    expect(thin.inputHash).not.toBe(full.inputHash)
  })
})

describe('GenerateVitalityStrategyUseCase: the stored proposal (WP04 review round)', () => {
  // reuse the stubs of the block above through a fresh run helper
  async function runWith(raw: VitalityRawSignals, modelDiagnosis: string) {
    const plans = new Map<string, StrategyPlan>()
    let reasonVi = ''
    const useCase = new GenerateVitalityStrategyUseCase({
      reader: { read: async () => raw },
      plans: {
        insertDraftIfNone: async (input) => {
          const id = '11111111-1111-4111-8111-111111111111'
          plans.set(id, { id, htxCode: input.htxCode, season: input.season, goals: input.goals, priorities: input.priorities, initiatives: input.initiatives, warnings: input.warnings, status: 'draft', proposalId: null, adoptedBy: null, adoptedAt: null, runId: input.runId, createdAt: new Date('2026-12-02T10:00:00Z') })
          return { id }
        },
        findById: async (_h, id) => plans.get(id) ?? null,
        linkProposal: async () => {},
        remove: async () => {},
        adoptedFor: async () => null,
      },
      proposals: {
        create: async (record) => {
          reasonVi = (record as unknown as { reasonVi: string }).reasonVi
          return { id: '22222222-2222-4222-8222-222222222222' }
        },
        createdSince: async () => false,
      },
      runs: { start: async () => ({ id: '33333333-3333-4333-8333-333333333333', correlationId: '44444444-4444-4444-8444-444444444444' }), finish: async () => 'finished' as const },
      advisor: {
        synthesize: async () => ({
          diagnosisVi: modelDiagnosis, goals: [], priorities: ['p'], initiatives: [], warnings: [],
          provider: 'anthropic', model: 'm', tokensIn: null, tokensOut: null, externalCalls: 1,
        }),
      },
      findOpenDraft: async () => null,
      supersedeOpenDraft: async () => {},
      loaders: { strategy_plans: async (_h, id) => (plans.get(id) ? strategyPlanValues(plans.get(id)!) : null) },
    })
    const out = await useCase.execute({ htxCode: 'DN', orgName: 'HTX thử', forceRefresh: true, now: new Date('2026-12-02T10:00:00Z') })
    return { reasonVi, out }
  }

  it('composite withheld: the stored reason starts with "Chưa đủ dữ liệu (N/5 trụ cột) · " and uses the snapshot diagnosis, not the model text with a score', async () => {
    const { reasonVi, out } = await runWith(thinEvidence(), 'Tổ chức đạt 80/100, rất khỏe')
    const own = compute(thinEvidence()).diagnosisVi
    expect(reasonVi).toBe(`Chưa đủ dữ liệu (2/5 trụ cột) · ${own}`)
    expect(reasonVi).not.toContain('80/100')
    expect(out.snapshot.diagnosisVi).toBe(own) // the panel does not show the model score either
  })

  it('composite published: the not-official label stays and the model diagnosis is used', async () => {
    const { reasonVi, out } = await runWith(fiveEvidence(), 'Chẩn đoán của mô hình')
    expect(reasonVi).toContain('Đo trên 5/5 trụ cột — chưa phải điểm chính thức')
    expect(reasonVi).toContain('Dữ liệu tổng hợp (mô phỏng)') // the snapshot provenance label (jest runs with no DXOS_DEPLOYMENT)
    expect(reasonVi).toContain('Chẩn đoán của mô hình')
    expect(out.snapshot.diagnosisVi).toBe('Chẩn đoán của mô hình')
  })
})

describe('GenerateVitalityStrategyUseCase: provenance follows the deployment (WP04 review round)', () => {
  async function snapshotFor(deployment: string | undefined) {
    if (deployment === undefined) delete process.env.DXOS_DEPLOYMENT
    else process.env.DXOS_DEPLOYMENT = deployment
    mockRead.mockResolvedValue(fiveEvidence())
    const result = await loadOrganizationVitality('DN', 'HTX thử')
    return (result as { snapshot: ReturnType<typeof compute> }).snapshot
  }

  it('production deployment: measured pillars and the snapshot are real', async () => {
    const snap = await snapshotFor('production')
    expect(snap.dataStatus).toBe('real')
    expect(snap.pillars.every((p) => p.dataStatus === 'real')).toBe(true)
  })

  it.each(['dev', 'demo', 'staging', '', undefined])('deployment %p: measured data is synthetic, never real', async (deployment) => {
    const snap = await snapshotFor(deployment)
    expect(snap.dataStatus).toBe('synthetic')
    expect(snap.pillars.every((p) => p.dataStatus === 'synthetic')).toBe(true)
  })
})

describe('loadOrganizationVitality: source failure', () => {
  it('answers the typed unavailable result when the reader throws, not null', async () => {
    mockRead.mockRejectedValue(new Error('connection refused'))
    const result = await loadOrganizationVitality('DN', 'HTX thử')
    expect(result).toEqual({ unavailable: true, reason: 'source_error' })
    expect(isVitalityUnavailable(result)).toBe(true)
  })

  it('answers the overview (not unavailable) when the reader works, even with no evidence', async () => {
    const empty = compute(thinEvidence()).raw
    mockRead.mockResolvedValue({ ...empty, finance: { ...empty.finance, hasData: false }, people: { ...empty.people, hasData: false } })
    const result = await loadOrganizationVitality('DN', 'HTX thử')
    expect(isVitalityUnavailable(result)).toBe(false)
    expect((result as { snapshot: { overallScore: number | null } }).snapshot.overallScore).toBeNull()
  })
})
