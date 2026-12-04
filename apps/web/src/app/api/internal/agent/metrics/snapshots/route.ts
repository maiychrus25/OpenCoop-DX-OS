// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAgentCaller } from '@/lib/api/internal-agent-auth'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { jsonBody } from '@/lib/api/route-helpers'
import { NotFoundError } from '@/domain/errors'
import { DATA_PROVENANCE_VALUES } from '@/domain/shared/data-provenance'
import { isMetricShadowEnabled } from '@/lib/flags/metric-shadow'
import { MetricReader } from '@/application/metrics/MetricReader'
import { RecordMetricObservationsUseCase } from '@/application/metrics/RecordMetricObservationsUseCase'
import { PrismaMetricSource } from '@/infrastructure/db/metrics/PrismaMetricSource'
import { PrismaMetricObservationRepository } from '@/infrastructure/db/metrics/PrismaMetricObservationRepository'
import { PrismaDataQualityIssueRepository } from '@/infrastructure/db/data-quality/PrismaDataQualityIssueRepository'
import { PrismaHtxProfileRepository } from '@/infrastructure/db/farm/PrismaHtxProfileRepository'

export const dynamic = 'force-dynamic'

const bodySchema = z.object({ data_status: z.enum(DATA_PROVENANCE_VALUES as [string, ...string[]]) }).strict()

/**
 * Shadow only (DXOS_METRIC_SHADOW): the daily snapshot of the agent's scheduler for the cooperative of its token (never of the body):
 * yesterday's figures, the settlement figures of the periods closed lately and the on-time rate whose deadline has just passed.
 * With the switch off it is a 404 before anything is read; a second call the same day adds nothing.
 */
async function postSnapshots(request: Request) {
  if (!isMetricShadowEnabled()) throw new NotFoundError()
  const caller = await requireAgentCaller(request)
  const body = bodySchema.parse(await jsonBody(request))
  const htx = await new PrismaHtxProfileRepository().findByCode(caller.htxCode)
  if (!htx) throw new NotFoundError()
  const source = new PrismaMetricSource()
  const useCase = new RecordMetricObservationsUseCase(new MetricReader(source), source, new PrismaMetricObservationRepository(), undefined, new PrismaDataQualityIssueRepository())
  const result = await useCase.executeDaily({ htxProfileId: htx.id, role: 'manager', packs: htx.enabledPacks }, body.data_status as 'real' | 'synthetic' | 'insufficient_evidence', 'scheduler')
  if (!result) throw new NotFoundError()
  return NextResponse.json({ data: result })
}

export const POST = withErrorHandler(postSnapshots)
