// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { requireRole } from '@/lib/api/route-helpers'
import { NotFoundError } from '@/domain/errors'
import { isMetricShadowEnabled } from '@/lib/flags/metric-shadow'
import { ListDataQualityIssuesUseCase } from '@/application/data-quality/DataQualityIssueUseCases'
import { PrismaDataQualityIssueRepository } from '@/infrastructure/db/data-quality/PrismaDataQualityIssueRepository'

export const dynamic = 'force-dynamic'

const querySchema = z.object({
  status: z.enum(['OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'DISMISSED']).default('OPEN'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().min(1).max(64).nullable().default(null),
})

/** Shadow only (DXOS_METRIC_SHADOW): the data quality queue of the signed-in cooperative, as far as the caller's role may see it. */
async function list(request: Request) {
  // The flag is checked before the session, so with it off the route is the same 404 for everyone.
  if (!isMetricShadowEnabled()) throw new NotFoundError()
  const tenant = await requireTenant()
  // The role is checked before the query: a farmer with a bad query still gets 403.
  requireRole(tenant, 'manager', 'accountant', 'officer')
  const params = new URL(request.url).searchParams
  const query = querySchema.parse({ status: params.get('status') ?? undefined, limit: params.get('limit') ?? undefined, cursor: params.get('cursor') })
  const data = await new ListDataQualityIssuesUseCase(new PrismaDataQualityIssueRepository()).execute({ htxProfileId: tenant.htxProfileId, userId: tenant.userId, role: tenant.role }, query)
  return NextResponse.json({ data })
}

export const GET = withErrorHandler(list)
