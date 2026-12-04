// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { paramOf, requireRole } from '@/lib/api/route-helpers'
import { NotFoundError } from '@/domain/errors'
import { isMetricShadowEnabled } from '@/lib/flags/metric-shadow'
import { AcknowledgeDataQualityIssueUseCase } from '@/application/data-quality/DataQualityIssueUseCases'
import { PrismaDataQualityIssueRepository } from '@/infrastructure/db/data-quality/PrismaDataQualityIssueRepository'

export const dynamic = 'force-dynamic'

/** Shadow only (DXOS_METRIC_SHADOW): the owner role or the manager marks an open item as seen. The cooperative comes from the session. */
async function acknowledge(_request: Request, context: unknown) {
  if (!isMetricShadowEnabled()) throw new NotFoundError()
  const tenant = await requireTenant()
  requireRole(tenant, 'manager', 'accountant', 'officer')
  const id = await paramOf(context)
  const data = await new AcknowledgeDataQualityIssueUseCase(new PrismaDataQualityIssueRepository()).execute({ htxProfileId: tenant.htxProfileId, userId: tenant.userId, role: tenant.role }, id)
  return NextResponse.json({ data })
}

export const POST = withErrorHandler(acknowledge)
