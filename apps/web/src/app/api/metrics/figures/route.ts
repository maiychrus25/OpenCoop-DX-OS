// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { requireRole } from '@/lib/api/route-helpers'
import { NotFoundError, ValidationError } from '@/domain/errors'
import { isMetricShadowEnabled } from '@/lib/flags/metric-shadow'
import { ReadMetricFigureUseCase } from '@/application/metrics/ReadMetricFigureUseCase'
import { PrismaMetricObservationRepository } from '@/infrastructure/db/metrics/PrismaMetricObservationRepository'
import { PrismaDataQualityIssueRepository } from '@/infrastructure/db/data-quality/PrismaDataQualityIssueRepository'

export const dynamic = 'force-dynamic'

const QUERY_KEYS = ['metric', 'version', 'scope']

/**
 * Shadow only (DXOS_METRIC_SHADOW): the stored, published figures of the signed-in user's cooperative with their quality badge.
 * Without a query it lists the figures the role may read; with `metric`, `version` and (optional) `scope` it returns one figure with
 * its lineage. It reads stored rows only and writes nothing. The cooperative comes from the session, never from the query.
 */
async function figures(request: Request) {
  // The flag is checked before the session, so with it off the route is the same 404 for everyone.
  if (!isMetricShadowEnabled()) throw new NotFoundError()
  const tenant = await requireTenant()
  requireRole(tenant, 'manager', 'accountant', 'officer')
  const params = new URL(request.url).searchParams
  for (const key of Array.from(params.keys())) if (!QUERY_KEYS.includes(key)) throw new ValidationError(`Tham số không hợp lệ: ${key}.`)
  const caller = { htxProfileId: tenant.htxProfileId, role: tenant.role as 'manager' | 'accountant' | 'officer', packs: tenant.enabledPacks }
  const useCase = new ReadMetricFigureUseCase(new PrismaMetricObservationRepository(), new PrismaDataQualityIssueRepository())
  const metric = params.get('metric')
  if (metric === null) {
    if (params.has('version') || params.has('scope')) throw new ValidationError('Cần nêu chỉ số (metric).')
    return NextResponse.json({ data: { figures: await useCase.list(caller) } })
  }
  const version = Number(params.get('version'))
  if (!Number.isInteger(version) || version < 1) throw new ValidationError('Cần nêu phiên bản chỉ số (version) là số nguyên dương.')
  return NextResponse.json({ data: await useCase.one(caller, { metric_id: metric, version, scope: params.get('scope') ?? 'htx' }, caller.role) })
}

export const GET = withErrorHandler(figures)
