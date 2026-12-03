// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { Prisma } from '@prisma/client'
import { CreateProposalUseCase } from '@/application/agent/CreateProposalUseCase'
import { EVIDENCE_LOADERS, type EvidenceLoaders } from '@/application/agent/actions/journal-evidence'
import { strategyPlanValues } from '@/application/agent/actions/strategy-evidence'
import { vnDayOf } from '@/application/agent/campaign/vn-day'
import { canonicalJson, evidenceDigest, sha256Hex } from '@/domain/agent/evidence'
import type { AgentRunRepository } from '@/domain/agent/ports/AgentRunRepository'
import type { AutopilotRepository } from '@/domain/agent/ports/AutopilotRepository'
import type { ProposalRepository } from '@/domain/agent/ports/ProposalRepository'
import type { StrategyPlanRepository } from '@/domain/agent/ports/StrategyPlanRepository'
import type { EvidenceRow } from '@/domain/agent/proposal'
import { seasonOfDay, type StrategyPlan } from '@/domain/agent/strategy'
import { compositeLabelVi, computeVitalitySnapshot, type VitalitySnapshot } from '@/domain/vitality/organization-vitality'
import type { VitalityStrategyAdvisor } from '@/infrastructure/ai/VitalityLlmAdapter'
import type { OrganizationVitalityReader } from '@/infrastructure/db/vitality/PostgresOrganizationVitalityReader'
import { prisma } from '@/infrastructure/db/prisma.client'
import { DATA_PROVENANCE_LABELS_VI } from '@/domain/shared/data-provenance'
import { measuredDataProvenance } from '@/lib/workspace-demo'

export interface SerializedStrategyPlan {
  id: string
  season: string
  status: StrategyPlan['status']
  goals: StrategyPlan['goals']
  priorities: string[]
  initiatives: StrategyPlan['initiatives']
  warnings: string[]
  proposalId: string | null
  adoptedBy: string | null
  adoptedAt: string | null
  createdAt: string
}

export interface VitalityOverview {
  htxCode: string
  orgName: string
  season: string
  snapshot: VitalitySnapshot
  adoptedPlan: SerializedStrategyPlan | null
  draftPlan: SerializedStrategyPlan | null
  pendingProposalId: string | null
  provider?: string
  model?: string
}

export function serializeStrategyPlan(plan: StrategyPlan | null): SerializedStrategyPlan | null {
  if (!plan) return null
  return {
    id: plan.id,
    season: plan.season,
    status: plan.status,
    goals: plan.goals,
    priorities: plan.priorities,
    initiatives: plan.initiatives,
    warnings: plan.warnings,
    proposalId: plan.proposalId,
    adoptedBy: plan.adoptedBy,
    adoptedAt: plan.adoptedAt ? plan.adoptedAt.toISOString() : null,
    createdAt: plan.createdAt.toISOString(),
  }
}

export interface VitalityStrategyDeps {
  reader: OrganizationVitalityReader
  plans: Pick<StrategyPlanRepository, 'insertDraftIfNone' | 'remove' | 'linkProposal' | 'findById' | 'adoptedFor'>
  proposals: Pick<ProposalRepository, 'create' | 'createdSince'>
  runs: Pick<AgentRunRepository, 'start' | 'finish'>
  advisor: VitalityStrategyAdvisor
  findOpenDraft?: (htxCode: string, season: string) => Promise<StrategyPlan | null>
  supersedeOpenDraft?: (htxCode: string, season: string) => Promise<void>
  autopilot?: Pick<AutopilotRepository, 'get'>
  loaders?: EvidenceLoaders
}

async function defaultFindOpenDraft(htxCode: string, season: string): Promise<StrategyPlan | null> {
  const rows = await prisma.$queryRaw<
    {
      id: string
      htx_code: string
      season: string
      goals: StrategyPlan['goals']
      priorities: string[]
      initiatives: StrategyPlan['initiatives']
      warnings: string[]
      status: StrategyPlan['status']
      proposal_id: string | null
      adopted_by: string | null
      adopted_at: Date | null
      run_id: string | null
      created_at: Date
    }[]
  >`
    SELECT sp.id::text AS id, sp.htx_code, sp.season, sp.goals, sp.priorities, sp.initiatives,
           sp.warnings, sp.status, sp.proposal_id::text AS proposal_id, sp.adopted_by,
           sp.adopted_at, sp.run_id::text AS run_id, sp.created_at
    FROM platform.strategy_plans sp
    WHERE sp.htx_code = ${htxCode} AND sp.season = ${season} AND sp.status = 'draft'
      AND (sp.proposal_id IS NULL
           OR EXISTS (SELECT 1 FROM platform.agent_proposals p WHERE p.id = sp.proposal_id AND p.status = 'proposed'))
    ORDER BY sp.created_at DESC LIMIT 1
  `
  const r = rows[0]
  if (!r) return null
  return {
    id: r.id,
    htxCode: r.htx_code,
    season: r.season,
    goals: r.goals,
    priorities: r.priorities,
    initiatives: r.initiatives,
    warnings: r.warnings,
    status: r.status,
    proposalId: r.proposal_id,
    adoptedBy: r.adopted_by,
    adoptedAt: r.adopted_at,
    runId: r.run_id,
    createdAt: r.created_at,
  }
}

async function defaultSupersedeOpenDraft(htxCode: string, season: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('dxos.actor', 'agent:strategy', true)`
    await tx.$executeRaw`
      UPDATE platform.agent_proposals p
      SET status = 'stale'
      WHERE p.htx_code = ${htxCode} AND p.status = 'proposed'
        AND p.id IN (
          SELECT sp.proposal_id FROM platform.strategy_plans sp
          WHERE sp.htx_code = ${htxCode} AND sp.season = ${season} AND sp.status = 'draft' AND sp.proposal_id IS NOT NULL
        )
    `
    await tx.$executeRaw`
      UPDATE platform.strategy_plans
      SET status = 'superseded'
      WHERE htx_code = ${htxCode} AND season = ${season} AND status = 'draft'
    `
  })
}

export class GetOrganizationVitalityUseCase {
  constructor(
    private readonly reader: OrganizationVitalityReader,
    private readonly plans: Pick<StrategyPlanRepository, 'adoptedFor'>,
    private readonly findOpenDraft: (htxCode: string, season: string) => Promise<StrategyPlan | null> = defaultFindOpenDraft,
  ) {}

  async execute(htxCode: string, orgName: string, now: Date = new Date()): Promise<VitalityOverview> {
    const season = seasonOfDay(vnDayOf(now))
    const [raw, adoptedPlan, draftPlan] = await Promise.all([
      this.reader.read(htxCode, now),
      this.plans.adoptedFor(htxCode, season),
      this.findOpenDraft(htxCode, season),
    ])
    const snapshot = computeVitalitySnapshot(raw, measuredDataProvenance())
    return {
      htxCode,
      orgName,
      season,
      snapshot,
      adoptedPlan: serializeStrategyPlan(adoptedPlan),
      draftPlan: serializeStrategyPlan(draftPlan),
      pendingProposalId: draftPlan?.proposalId ?? null,
    }
  }
}

export class GenerateVitalityStrategyUseCase {
  constructor(private readonly deps: VitalityStrategyDeps) {}

  async execute(input: {
    htxCode: string
    orgName: string
    forceRefresh?: boolean
    gatewayToken?: string | null
    now?: Date
  }): Promise<VitalityOverview> {
    const now = input.now ?? new Date()
    const season = seasonOfDay(vnDayOf(now))
    const raw = await this.deps.reader.read(input.htxCode, now)
    const snapshot = computeVitalitySnapshot(raw, measuredDataProvenance())

    const findOpenDraft = this.deps.findOpenDraft ?? defaultFindOpenDraft
    const supersedeOpenDraft = this.deps.supersedeOpenDraft ?? defaultSupersedeOpenDraft

    if (input.forceRefresh) {
      await supersedeOpenDraft(input.htxCode, season)
    } else {
      const existingDraft = await findOpenDraft(input.htxCode, season)
      if (existingDraft) {
        const adoptedPlan = await this.deps.plans.adoptedFor(input.htxCode, season)
        return {
          htxCode: input.htxCode,
          orgName: input.orgName,
          season,
          snapshot,
          adoptedPlan: serializeStrategyPlan(adoptedPlan),
          draftPlan: serializeStrategyPlan(existingDraft),
          pendingProposalId: existingDraft.proposalId ?? null,
        }
      }
    }

    // A withheld composite stays out of the hash; coverage takes its place so a change of evidence still changes the hash.
    const inputHash = sha256Hex(
      canonicalJson({
        htxCode: input.htxCode,
        season,
        ...(snapshot.overallScore !== null ? { score: snapshot.overallScore } : {}),
        coverage: snapshot.coverage.measuredPillars,
        state: snapshot.state,
      }),
    )
    const run = await this.deps.runs.start({
      htxCode: input.htxCode,
      agent: 'strategy',
      trigger: 'manual',
      provider: 'rules',
      model: 'vitality-rules-v1',
      promptVersion: 'vitality-v1',
      inputHash,
    })

    const synthesized = await this.deps.advisor.synthesize(input.orgName, season, snapshot, input.gatewayToken)

    const stored = await this.deps.plans.insertDraftIfNone({
      htxCode: input.htxCode,
      season,
      goals: synthesized.goals,
      priorities: synthesized.priorities,
      initiatives: synthesized.initiatives,
      warnings: synthesized.warnings,
      runId: run.id,
    })

    if (!stored) {
      await this.deps.runs.finish(input.htxCode, run.id, {
        status: 'ok',
        provider: synthesized.provider,
        model: synthesized.model,
        tokensIn: synthesized.tokensIn,
        tokensOut: synthesized.tokensOut,
        externalCalls: synthesized.externalCalls,
      })
      const [adoptedPlan, draftPlan] = await Promise.all([
        this.deps.plans.adoptedFor(input.htxCode, season),
        findOpenDraft(input.htxCode, season),
      ])
      return {
        htxCode: input.htxCode,
        orgName: input.orgName,
        season,
        snapshot,
        adoptedPlan: serializeStrategyPlan(adoptedPlan),
        draftPlan: serializeStrategyPlan(draftPlan),
        pendingProposalId: draftPlan?.proposalId ?? null,
        provider: synthesized.provider,
        model: synthesized.model,
      }
    }

    let createdProposalId: string | null = null
    try {
      const plan = await this.deps.plans.findById(input.htxCode, stored.id)
      if (!plan) throw new Error('PLAN_NOT_FOUND_AFTER_INSERT')
      const values = strategyPlanValues(plan)
      const row: EvidenceRow = { table: 'strategy_plans', id: plan.id, sha256: sha256Hex(canonicalJson(values)), values }
      const created = await new CreateProposalUseCase(
        this.deps.proposals,
        this.deps.loaders ?? EVIDENCE_LOADERS,
        this.deps.autopilot,
      ).execute({
        htxCode: input.htxCode,
        runId: run.id,
        agent: 'strategy',
        kind: 'strategy.adopt',
        payload: { plan_id: plan.id },
        // A withheld composite means the model's text is not trusted to be score-free: the snapshot's own diagnosis is stored.
        reasonVi:
          snapshot.overallScore === null
            ? `Chưa đủ dữ liệu (${snapshot.coverage.measuredPillars}/${snapshot.coverage.totalPillars} trụ cột) · ${snapshot.diagnosisVi}`
            : `Chiến lược ${season} từ Sức sống Tổ chức (${snapshot.overallScore}/100, ${compositeLabelVi(snapshot.coverage)}, ${DATA_PROVENANCE_LABELS_VI[snapshot.dataStatus]} · ${snapshot.stateLabelVi}): ${synthesized.diagnosisVi}`,
        evidence: { rows: [row], sha256: evidenceDigest([row]) },
        origin: 'agent',
        now,
      })
      if (!created) throw new Error('PROPOSAL_DEDUPED')
      createdProposalId = created.id
      await this.deps.plans.linkProposal(input.htxCode, plan.id, created.id)
      await this.deps.runs.finish(input.htxCode, run.id, {
        status: 'ok',
        provider: synthesized.provider,
        model: synthesized.model,
        tokensIn: synthesized.tokensIn,
        tokensOut: synthesized.tokensOut,
        externalCalls: synthesized.externalCalls,
      })
    } catch (err) {
      await this.deps.plans.remove(input.htxCode, stored.id).catch(() => {})
      await this.deps.runs.finish(input.htxCode, run.id, {
        status: 'failed',
        error: err instanceof Error ? err.message.slice(0, 500) : String(err).slice(0, 500),
      }).catch(() => {})
      throw err
    }

    const [adoptedPlan, draftPlan] = await Promise.all([
      this.deps.plans.adoptedFor(input.htxCode, season),
      this.deps.plans.findById(input.htxCode, stored.id),
    ])

    return {
      htxCode: input.htxCode,
      orgName: input.orgName,
      season,
      snapshot: snapshot.overallScore === null ? snapshot : { ...snapshot, diagnosisVi: synthesized.diagnosisVi },
      adoptedPlan: serializeStrategyPlan(adoptedPlan),
      draftPlan: serializeStrategyPlan(draftPlan),
      pendingProposalId: createdProposalId,
      provider: synthesized.provider,
      model: synthesized.model,
    }
  }
}

export const __internal = { Prisma }
