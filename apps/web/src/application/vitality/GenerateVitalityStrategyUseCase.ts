// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { Prisma } from '@prisma/client'
import { vnDayOf } from '@/application/agent/campaign/vn-day'
import type { StrategyPlanRepository } from '@/domain/agent/ports/StrategyPlanRepository'
import { seasonOfDay, type StrategyPlan } from '@/domain/agent/strategy'
import { computeVitalitySnapshot, type VitalitySnapshot } from '@/domain/vitality/organization-vitality'
import type { VitalityStrategyAdvisor } from '@/infrastructure/ai/VitalityLlmAdapter'
import type { OrganizationVitalityReader } from '@/infrastructure/db/vitality/PostgresOrganizationVitalityReader'
import { prisma } from '@/infrastructure/db/prisma.client'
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
  plans: Pick<StrategyPlanRepository, 'adoptedFor'>
  advisor: VitalityStrategyAdvisor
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

/**
 * A draft strategy for display only. It stores nothing: no plan row, no run, no proposal, no `origin`, and it supersedes nothing.
 * A person's click must not create a proposal recorded as the agent's (Core WP19-03 N11); the agent path that would create one
 * (`app/api/internal/agent/strategy/*`, behind the agent token) is not reachable from a session in this build.
 */
export class GenerateVitalityStrategyUseCase {
  constructor(private readonly deps: VitalityStrategyDeps) {}

  async execute(input: {
    htxCode: string
    orgName: string
    gatewayToken?: string | null
    now?: Date
  }): Promise<VitalityOverview> {
    const now = input.now ?? new Date()
    const season = seasonOfDay(vnDayOf(now))
    const raw = await this.deps.reader.read(input.htxCode, now)
    const snapshot = computeVitalitySnapshot(raw, measuredDataProvenance())
    const synthesized = await this.deps.advisor.synthesize(input.orgName, season, snapshot, input.gatewayToken)
    const adoptedPlan = await this.deps.plans.adoptedFor(input.htxCode, season)
    return {
      htxCode: input.htxCode,
      orgName: input.orgName,
      season,
      // A withheld composite keeps the snapshot's own diagnosis: the model's text is not trusted to be score-free.
      snapshot: snapshot.overallScore === null ? snapshot : { ...snapshot, diagnosisVi: synthesized.diagnosisVi },
      adoptedPlan: serializeStrategyPlan(adoptedPlan),
      draftPlan: {
        id: `preview-${season}`,
        season,
        status: 'draft',
        goals: synthesized.goals,
        priorities: synthesized.priorities,
        initiatives: synthesized.initiatives,
        warnings: synthesized.warnings,
        proposalId: null,
        adoptedBy: null,
        adoptedAt: null,
        createdAt: now.toISOString(),
      },
      pendingProposalId: null,
      provider: synthesized.provider,
      model: synthesized.model,
    }
  }
}

export const __internal = { Prisma }
