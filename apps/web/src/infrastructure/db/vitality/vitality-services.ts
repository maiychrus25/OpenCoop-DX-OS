// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { GenerateVitalityStrategyUseCase, GetOrganizationVitalityUseCase, type VitalityOverview } from '@/application/vitality/GenerateVitalityStrategyUseCase'
import { VitalityLlmAdapter } from '@/infrastructure/ai/VitalityLlmAdapter'
import { PrismaAgentRunRepository } from '@/infrastructure/db/agent/PrismaAgentRunRepository'
import { PrismaProposalRepository } from '@/infrastructure/db/agent/PrismaProposalRepository'
import { PrismaStrategyPlanRepository } from '@/infrastructure/db/agent/PrismaStrategyPlanRepository'
import { PostgresOrganizationVitalityReader } from '@/infrastructure/db/vitality/PostgresOrganizationVitalityReader'
import { prisma } from '@/infrastructure/db/prisma.client'
import type { VitalityUnavailable } from '@/domain/vitality/organization-vitality'
import { logger } from '@/lib/logger'

/** A typed `unavailable` result when the source cannot be read: callers show it, they never treat it as "no data". */
export async function loadOrganizationVitality(
  htxCode: string,
  orgName?: string,
): Promise<VitalityOverview | VitalityUnavailable> {
  try {
    const resolvedName =
      orgName ||
      (await prisma.htxProfile.findUnique({ where: { htx_code: htxCode }, select: { name: true } }))?.name ||
      htxCode
    return await new GetOrganizationVitalityUseCase(
      new PostgresOrganizationVitalityReader(),
      new PrismaStrategyPlanRepository(),
    ).execute(htxCode, resolvedName)
  } catch (error) {
    logger.error('Organization vitality could not be read', { error })
    return { unavailable: true, reason: 'source_error' }
  }
}

export async function generateOrganizationVitalityStrategy(input: {
  htxCode: string
  orgName?: string
  forceRefresh?: boolean
  gatewayToken?: string | null
}): Promise<VitalityOverview> {
  const resolvedName =
    input.orgName ||
    (await prisma.htxProfile.findUnique({ where: { htx_code: input.htxCode }, select: { name: true } }))?.name ||
    input.htxCode
  return new GenerateVitalityStrategyUseCase({
    reader: new PostgresOrganizationVitalityReader(),
    plans: new PrismaStrategyPlanRepository(),
    proposals: new PrismaProposalRepository(),
    runs: new PrismaAgentRunRepository(),
    advisor: new VitalityLlmAdapter(),
  }).execute({
    htxCode: input.htxCode,
    orgName: resolvedName,
    forceRefresh: input.forceRefresh,
    gatewayToken: input.gatewayToken,
  })
}
