// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ForbiddenError, NotFoundError } from '@/domain/errors'
import { reconcileRow, type ReconcileRow } from '@/domain/metrics/reconcile'
import type { MetricSource } from '@/domain/metrics/ports/MetricSource'
import type { BoardSource } from '@/domain/board/ports/BoardSource'
import type { DirectorBoard } from '@/domain/board/views'
import { isMetricShadowEnabled } from '@/lib/flags/metric-shadow'
import { vnDayStart } from '@/application/agent/campaign/vn-day'
import type { MetricCaller, MetricReader } from './MetricReader'

const DAY_MS = 24 * 60 * 60 * 1000

export interface ReconciliationReport {
  period_code: string
  period: { from: string; to: string }
  as_of: string
  rows: ReconcileRow[]
}

/**
 * Input of the dual-run report the product owner reads (PO decision 2026-12-04, item 11): for one cooperative and one
 * settlement period, per metric, the Dashboard's number, the registry's number, their difference and the data state.
 * Shadow only: with DXOS_METRIC_SHADOW off it does nothing and returns null. It reads and writes nothing else.
 */
export class ReconcileMetricsUseCase {
  constructor(
    private readonly reader: MetricReader,
    private readonly source: MetricSource,
    private readonly board: { read(htxProfileId: string, now: Date, role: 'manager' | 'accountant'): Promise<DirectorBoard> },
    private readonly leaf: Pick<BoardSource, 'leafBetween'>,
  ) {}

  async execute(caller: MetricCaller, periodCode: string, asOf: Date): Promise<ReconciliationReport | null> {
    if (!isMetricShadowEnabled()) return null
    if (caller.role === 'officer') throw new ForbiddenError('Vai trò này không được xem đối soát tiền.', 'METRIC_FORBIDDEN')
    const { htxProfileId } = caller
    const lines = await this.source.periodLines(htxProfileId, periodCode)
    if (!lines) throw new NotFoundError('Kỳ quyết toán không tồn tại.')
    const period = { from: lines.date_from, to: lines.date_to }
    const [dashboard, leaf] = await Promise.all([
      this.board.read(htxProfileId, asOf, caller.role),
      this.leaf.leafBetween(htxProfileId, vnDayStart(period.from), new Date(vnDayStart(period.to).getTime() + DAY_MS)),
    ])
    const ask = (id: string, scope: string, window: typeof period | null) => this.reader.read(caller, id, 1, scope, window, asOf)
    const [kg, amount, closed, open, total] = await Promise.all([
      ask('leaf.net_kg', 'htx', period), ask('leaf.amount_vnd', 'htx', period), ask('payable.closed_unpaid_vnd', 'htx', null),
      ask('payable.open_total_vnd', 'htx', null), ask('settlement.period_total_vnd', `period:${periodCode}`, null),
    ])
    // A block of the Dashboard that failed to load is null: its old value is missing, never 0.
    const rows = [
      reconcileRow({ id: kg.metric_id, version: 1 }, leaf.net_kg.toFixed(1), kg),
      reconcileRow({ id: amount.metric_id, version: 1 }, leaf.amount_vnd.toString(), amount),
      reconcileRow({ id: closed.metric_id, version: 1 }, dashboard.payable?.unpaid_lines_vnd ?? null, closed),
      reconcileRow({ id: open.metric_id, version: 1 }, dashboard.payable?.total_vnd ?? null, open),
      // The stored lines are the original; no Dashboard figure exists for a period total.
      reconcileRow({ id: total.metric_id, version: 1 }, lines.status === 'CLOSED' ? lines.total_vnd.toString() : null, total),
    ]
    return { period_code: periodCode, period, as_of: asOf.toISOString(), rows }
  }
}
