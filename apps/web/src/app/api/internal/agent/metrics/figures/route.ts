// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { requireAgentCaller } from '@/lib/api/internal-agent-auth'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { NotFoundError, ValidationError } from '@/domain/errors'
import { isMetricShadowEnabled } from '@/lib/flags/metric-shadow'
import { ReadMetricFigureUseCase } from '@/application/metrics/ReadMetricFigureUseCase'
import { PrismaMetricObservationRepository } from '@/infrastructure/db/metrics/PrismaMetricObservationRepository'
import { PrismaDataQualityIssueRepository } from '@/infrastructure/db/data-quality/PrismaDataQualityIssueRepository'
import { PrismaHtxProfileRepository } from '@/infrastructure/db/farm/PrismaHtxProfileRepository'

export const dynamic = 'force-dynamic'

const QUERY_KEYS = ['metric', 'version', 'scope']

/**
 * Shadow only (DXOS_METRIC_SHADOW): one stored `ai.*` figure with its badge for the cooperative of the agent's token (never of the query).
 * The agent gets the same figure and badge as the manager's door; its lineage never carries a user id. Any other metric is 403.
 */
async function getFigure(request: Request) {
  if (!isMetricShadowEnabled()) throw new NotFoundError()
  const caller = await requireAgentCaller(request)
  const params = new URL(request.url).searchParams
  for (const key of Array.from(params.keys())) if (!QUERY_KEYS.includes(key)) throw new ValidationError(`Tham số không hợp lệ: ${key}.`)
  const metric = params.get('metric')
  const version = Number(params.get('version'))
  if (!metric || !Number.isInteger(version) || version < 1) throw new ValidationError('Cần nêu chỉ số (metric) và phiên bản (version) là số nguyên dương.')
  const htx = await new PrismaHtxProfileRepository().findByCode(caller.htxCode)
  if (!htx) throw new NotFoundError()
  const useCase = new ReadMetricFigureUseCase(new PrismaMetricObservationRepository(), new PrismaDataQualityIssueRepository())
  const figure = await useCase.one({ htxProfileId: htx.id, role: 'manager', packs: htx.enabledPacks }, { metric_id: metric, version, scope: params.get('scope') ?? 'htx' }, 'agent')
  return NextResponse.json({ data: figure })
}

export const GET = withErrorHandler(getFigure)
