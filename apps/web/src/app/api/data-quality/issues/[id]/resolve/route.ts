// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { jsonBody, paramOf, requireRole } from '@/lib/api/route-helpers'
import { NotFoundError } from '@/domain/errors'
import { isMetricShadowEnabled } from '@/lib/flags/metric-shadow'
import { ResolveDataQualityIssueUseCase } from '@/application/data-quality/DataQualityIssueUseCases'
import { PrismaDataQualityIssueRepository } from '@/infrastructure/db/data-quality/PrismaDataQualityIssueRepository'

export const dynamic = 'force-dynamic'

const bodySchema = z.object({
  outcome: z.enum(['RESOLVED', 'DISMISSED']),
  note: z.string().trim().min(10).max(2000),
  ref: z.string().trim().min(1).max(200).optional(),
}).strict()

/** Shadow only (DXOS_METRIC_SHADOW): the owner role or the manager closes an item with a note. It never changes a stored figure. */
async function resolve(request: Request, context: unknown) {
  if (!isMetricShadowEnabled()) throw new NotFoundError()
  const tenant = await requireTenant()
  // The role is checked before the body: a farmer with a bad body still gets 403.
  requireRole(tenant, 'manager', 'accountant', 'officer')
  const id = await paramOf(context)
  const body = bodySchema.parse(await jsonBody(request))
  const data = await new ResolveDataQualityIssueUseCase(new PrismaDataQualityIssueRepository()).execute(
    { htxProfileId: tenant.htxProfileId, userId: tenant.userId, role: tenant.role },
    id,
    { outcome: body.outcome, note: body.note, ref: body.ref ?? null },
  )
  return NextResponse.json({ data })
}

export const POST = withErrorHandler(resolve)
