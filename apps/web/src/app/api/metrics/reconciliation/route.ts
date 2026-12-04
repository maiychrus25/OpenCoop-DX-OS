// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { requireRole } from '@/lib/api/route-helpers'
import { NotFoundError, ValidationError } from '@/domain/errors'
import { isDataProvenance } from '@/domain/shared/data-provenance'
import { isMetricShadowEnabled } from '@/lib/flags/metric-shadow'
import { MetricReader } from '@/application/metrics/MetricReader'
import { ReconcileMetricsUseCase, type PeriodScreens } from '@/application/metrics/ReconcileMetricsUseCase'
import { DirectorBoardUseCase } from '@/application/board/DirectorBoardUseCase'
import { GetSettlementUseCase } from '@/application/ledger/SettlementUseCases'
import { SeasonReportUseCase } from '@/application/report/SeasonReportUseCase'
import { PrismaMetricSource } from '@/infrastructure/db/metrics/PrismaMetricSource'
import { PrismaMetricObservationRepository } from '@/infrastructure/db/metrics/PrismaMetricObservationRepository'
import { PrismaBoardSource } from '@/infrastructure/db/board/PrismaBoardSource'
import { PrismaSettlementRepository } from '@/infrastructure/db/ledger/PrismaSettlementRepository'
import { PrismaReportSource } from '@/infrastructure/db/report/PrismaReportSource'
import { PrismaHpdiSource } from '@/infrastructure/db/hpdi/PrismaHpdiSource'

export const dynamic = 'force-dynamic'

/** A period code is a short label; a longer value cannot name a period and is refused before any query. */
const MAX_PERIOD_CODE_LENGTH = 64

/**
 * Shadow only (DXOS_METRIC_SHADOW): the dual-run report of one closed settlement period, as JSON for a person to read. It reads;
 * it changes no Dashboard number and no A10 input. `period` is the period code; `data_status` says whether the data is real,
 * synthetic or without enough evidence, and the caller states it.
 */
async function report(request: Request) {
  if (!isMetricShadowEnabled()) throw new NotFoundError()
  const tenant = await requireTenant()
  requireRole(tenant, 'manager')
  const params = new URL(request.url).searchParams
  const period = params.get('period')
  const dataStatus = params.get('data_status')
  if (!period) throw new ValidationError('Cần mã kỳ quyết toán (period).', 'METRIC_PERIOD_REQUIRED')
  if (period.length > MAX_PERIOD_CODE_LENGTH) throw new ValidationError('Mã kỳ quyết toán quá dài.')
  if (!isDataProvenance(dataStatus)) throw new ValidationError('Cần nêu dữ liệu là thật, tổng hợp hay chưa đủ bằng chứng.', 'METRIC_PROVENANCE_REQUIRED')

  const source = new PrismaMetricSource()
  const screens: PeriodScreens = {
    settlementTotalVnd: async (periodId) => (await new GetSettlementUseCase(new PrismaSettlementRepository()).execute(tenant, periodId)).totals.payable_vnd,
    purchasesTotal: async (from, to) => {
      const total = (await new SeasonReportUseCase(new PrismaReportSource()).read(tenant.htxProfileId, from, to)).purchases?.total
      return total ? { net_kg: total.net_kg.toFixed(1), amount_vnd: total.amount_vnd } : null
    },
    hpdiApproval: async () => {
      const raw = await new PrismaHpdiSource().load(tenant.htxProfileId, tenant.htxCode, new Date())
      return { approved: raw.proposalsApproved30d, decided: raw.proposalsDecided30d }
    },
  }
  const useCase = new ReconcileMetricsUseCase(new MetricReader(source), source, new DirectorBoardUseCase(new PrismaBoardSource()), () => new Date(), { repository: new PrismaMetricObservationRepository(), screens })
  const result = await useCase.execute({ htxProfileId: tenant.htxProfileId, role: 'manager' }, period, dataStatus)
  if (!result) throw new NotFoundError()
  return NextResponse.json({ data: result })
}

export const GET = withErrorHandler(report)
