// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { jsonBody, requireRole } from '@/lib/api/route-helpers'
import { NotFoundError } from '@/domain/errors'
import { DATA_PROVENANCE_VALUES } from '@/domain/shared/data-provenance'
import { isMetricShadowEnabled } from '@/lib/flags/metric-shadow'
import { MetricReader } from '@/application/metrics/MetricReader'
import { RecordMetricObservationsUseCase } from '@/application/metrics/RecordMetricObservationsUseCase'
import { PrismaMetricSource } from '@/infrastructure/db/metrics/PrismaMetricSource'
import { PrismaMetricObservationRepository } from '@/infrastructure/db/metrics/PrismaMetricObservationRepository'
import { PrismaDataQualityIssueRepository } from '@/infrastructure/db/data-quality/PrismaDataQualityIssueRepository'

export const dynamic = 'force-dynamic'

const bodySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  data_status: z.enum(DATA_PROVENANCE_VALUES as [string, ...string[]]),
}).strict()

/** Shadow only (DXOS_METRIC_SHADOW): appends the metric observations of one closed window of the signed-in manager's cooperative. */
async function record(request: Request) {
  // The flag is checked before the session, so with it off the route is the same 404 for everyone.
  if (!isMetricShadowEnabled()) throw new NotFoundError()
  const tenant = await requireTenant()
  requireRole(tenant, 'manager')
  const body = bodySchema.parse(await jsonBody(request))
  const source = new PrismaMetricSource()
  const useCase = new RecordMetricObservationsUseCase(new MetricReader(source), source, new PrismaMetricObservationRepository(), undefined, new PrismaDataQualityIssueRepository())
  const result = await useCase.execute({ htxProfileId: tenant.htxProfileId, role: 'manager', packs: tenant.enabledPacks }, { from: body.from, to: body.to }, body.data_status as 'real' | 'synthetic' | 'insufficient_evidence', `manager:${tenant.userId}`)
  if (!result) throw new NotFoundError()
  return NextResponse.json({ data: result }, { status: 200 })
}

export const POST = withErrorHandler(record)
