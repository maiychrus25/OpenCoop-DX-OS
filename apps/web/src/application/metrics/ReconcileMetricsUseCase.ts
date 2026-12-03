// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ForbiddenError, NotFoundError, ValidationError } from '@/domain/errors'
import { reconcileRow, type ReconcileRow } from '@/domain/metrics/reconcile'
import type { MetricSource } from '@/domain/metrics/ports/MetricSource'
import type { DirectorBoard } from '@/domain/board/views'
import { isDataProvenance, type DataProvenance } from '@/domain/shared/data-provenance'
import { isMetricShadowEnabled } from '@/lib/flags/metric-shadow'
import { vnDayOf } from '@/application/agent/campaign/vn-day'
import type { MetricCaller, MetricReader } from './MetricReader'

/** "Now" is allowed to be this far from the clock of the caller. */
const NOW_TOLERANCE_MS = 5 * 60 * 1000

export interface ReconciliationReport {
  period_code: string
  period: { from: string; to: string }
  as_of: string
  rows: ReconcileRow[]
}

/**
 * Input of the dual-run report the product owner reads (PO decision 2026-12-04, item 11): for one cooperative and one
 * settlement period, per metric, the Dashboard's number, the registry's number, their difference where it means something,
 * and the data state. Shadow only: with DXOS_METRIC_SHADOW off it does nothing and returns null.
 *
 * Only "now": the Dashboard ignores `asOf` and always reads the current state, so comparing it with a registry number at a
 * past `asOf` would put weeks of unrelated leaf money into the difference. Another `asOf` is refused until stored snapshots exist.
 * Most lines compare a source with itself and say so (`same_source`); only `payable.open_total_vnd` is an independent comparison.
 * That one compares two reads that are not one snapshot (the Dashboard's on the global client, the registry's in its own
 * RepeatableRead transaction): a ticket saved or a closing committed between them shows as a difference, so re-run when a
 * difference is not explained by the five parts.
 */
export class ReconcileMetricsUseCase {
  constructor(
    private readonly reader: MetricReader,
    private readonly source: MetricSource,
    private readonly board: { read(htxProfileId: string, now: Date, role: 'manager' | 'accountant'): Promise<DirectorBoard> },
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(caller: MetricCaller, periodCode: string, provenance: DataProvenance, asOf: Date = this.now()): Promise<ReconciliationReport | null> {
    if (!isMetricShadowEnabled()) return null
    // Allow by list, before any query: an unknown or missing role reads nothing, and the officer has no money numbers.
    const role = caller.role
    if (role !== 'manager' && role !== 'accountant') throw new ForbiddenError('Vai trò này không được xem đối soát tiền.', 'METRIC_FORBIDDEN')
    if (!isDataProvenance(provenance)) throw new ValidationError('Cần nêu dữ liệu là thật, tổng hợp hay chưa đủ bằng chứng.', 'METRIC_PROVENANCE_REQUIRED')
    if (Math.abs(asOf.getTime() - this.now().getTime()) > NOW_TOLERANCE_MS) {
      throw new ValidationError('Đối soát chỉ chạy ở thời điểm hiện tại: bảng điều hành không đọc được quá khứ.', 'METRIC_AS_OF_NOT_NOW')
    }
    const { htxProfileId } = caller
    const lines = await this.source.periodLines(htxProfileId, periodCode)
    if (!lines) throw new NotFoundError('Kỳ quyết toán không tồn tại.')
    const today = { from: vnDayOf(asOf), to: vnDayOf(asOf) }
    const ask = (id: string, scope: string, window: typeof today | null) => this.reader.read(caller, id, 1, scope, window, asOf, provenance)
    const [dashboard, kg, amount, closed, open, total] = await Promise.all([
      this.board.read(htxProfileId, asOf, role),
      ask('leaf.net_kg', 'htx', today), ask('leaf.amount_vnd', 'htx', today), ask('payable.closed_unpaid_vnd', 'htx', null),
      ask('payable.open_total_vnd', 'htx', null), ask('settlement.period_total_vnd', `period:${periodCode}`, null),
    ])
    // A block of the Dashboard that failed to load is null: its old value is missing, never 0.
    const rows = [
      // The Dashboard's one-day leaf block and the registry's today both end in `PrismaBoardSource.leafBetween`.
      reconcileRow({ id: kg.metric_id, version: 1 }, 'same_source', dashboard.leaf ? dashboard.leaf.net_kg.toFixed(1) : null, kg),
      reconcileRow({ id: amount.metric_id, version: 1 }, 'same_source', dashboard.leaf?.amount_vnd ?? null, amount),
      // The registry reads `PrismaBoardSource.payable` for it too.
      reconcileRow({ id: closed.metric_id, version: 1 }, 'same_source', dashboard.payable?.unpaid_lines_vnd ?? null, closed),
      // Independent: the Dashboard adds three sums over the cooperative, the registry settles every household as a closing would.
      reconcileRow({ id: open.metric_id, version: 1 }, 'independent', dashboard.payable?.total_vnd ?? null, open,
        'Hai lần đọc không cùng một ảnh chụp: phiếu vừa lưu hoặc kỳ vừa chốt giữa hai lần đọc hiện thành chênh lệch; chạy lại khi chênh lệch không giải thích được bằng năm phần.'),
      // The Dashboard has no period total.
      reconcileRow({ id: total.metric_id, version: 1 }, 'no_old_figure', null, total),
    ]
    return { period_code: periodCode, period: { from: lines.date_from, to: lines.date_to }, as_of: asOf.toISOString(), rows }
  }
}
