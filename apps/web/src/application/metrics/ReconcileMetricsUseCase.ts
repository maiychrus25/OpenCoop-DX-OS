// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ForbiddenError, NotFoundError, ValidationError } from '@/domain/errors'
import { reconcileRow, type ReconcileRow } from '@/domain/metrics/reconcile'
import { ratioOf } from '@/domain/metrics/formulas'
import type { MetricSource } from '@/domain/metrics/ports/MetricSource'
import type { DirectorBoard } from '@/domain/board/views'
import { isDataProvenance, type DataProvenance } from '@/domain/shared/data-provenance'
import { isMetricShadowEnabled } from '@/lib/flags/metric-shadow'
import type { MetricObservationRepository } from '@/domain/metrics/ports/MetricObservationRepository'
import { vnDayOf, vnDayStart } from '@/application/agent/campaign/vn-day'
import { logger } from '@/lib/logger'
import type { MetricCaller, MetricReader } from './MetricReader'

/** "Now" is allowed to be this far from the clock of the caller. */
const NOW_TOLERANCE_MS = 5 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

export interface ReconciliationReport {
  period_code: string
  period: { from: string; to: string }
  as_of: string
  /** The live registry readings against the Dashboard (see the class comment). */
  rows: ReconcileRow[]
  /** The stored observations of this period against the figures the settlement and report screens show; empty when no store is wired. */
  stored: ReconcileRow[]
}

/** The figures of the existing screens for one closed period, read the way those screens read them. A figure that cannot be read is null, never 0. */
export interface PeriodScreens {
  /** The total payable of the period's lines as the settlement screen sums them. */
  settlementTotalVnd(periodId: string): Promise<string | null>
  /** The purchases total of the season report for the days of the period (kg to one decimal, whole dong). */
  purchasesTotal(from: string, to: string): Promise<{ net_kg: string; amount_vnd: string } | null>
  /** The HPDI "I" axis figure, pooled over the cooperative: decisions of a person in 30 days to now, and how many were not rejected. */
  hpdiApproval(): Promise<{ approved: number; decided: number } | null>
}

export interface StoredComparison {
  repository: MetricObservationRepository
  screens: PeriodScreens
}

/** The metrics a writer run stores for a period, and whether a screen shows the same figure today (`independent`) or not (`no_old_figure`). */
const STORED_FOR_PERIOD: { id: string; comparison: 'independent' | 'different_window' | 'no_old_figure' }[] = [
  { id: 'leaf.net_kg', comparison: 'independent' },
  { id: 'leaf.amount_vnd', comparison: 'independent' },
  { id: 'ticket.void_rate', comparison: 'no_old_figure' },
  { id: 'period_closed_on_time_rate', comparison: 'no_old_figure' },
  { id: 'settlement.period_total_vnd', comparison: 'independent' },
  { id: 'settlement.close_to_paid_hours', comparison: 'no_old_figure' },
  { id: 'settlement.line_first_pass_rate', comparison: 'no_old_figure' },
  { id: 'ai.proposal_approval_rate', comparison: 'different_window' },
]

const PERIOD_TOTAL_NOTE = 'Cả hai phía cộng cùng các dòng đã lưu của kỳ (hai cách cộng), nên chênh lệch bằng 0 chỉ cho thấy hai cách cộng khớp nhau, không phải một kiểm tra độc lập.'
const APPROVAL_NOTE = 'Hai định nghĩa và hai thời điểm: HPDI lấy quyết định của người trong 30 ngày đến lúc đọc báo cáo (gộp cả hợp tác xã); chỉ số v1 lấy 28 ngày kết thúc lúc 00:00 ngày sau kỳ. Phía HPDI được đọc lúc đọc báo cáo, nên chênh lệch đo cả vị trí thời gian lẫn định nghĩa, không phải lỗi.'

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
    private readonly stored: StoredComparison | null = null,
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
    return { period_code: periodCode, period: { from: lines.date_from, to: lines.date_to }, as_of: asOf.toISOString(), rows, stored: await this.storedRows(htxProfileId, periodCode, lines) }
  }

  /** One line per figure a writer run stores for the period: what is stored, and what the settlement or report screen shows for it. */
  private async storedRows(htxProfileId: string, code: string, period: { period_id: string; date_from: string; date_to: string }): Promise<ReconcileRow[]> {
    if (!this.stored) return []
    const { repository, screens } = this.stored
    const from = vnDayStart(period.date_from)
    const to = new Date(vnDayStart(period.date_to).getTime() + DAY_MS)
    // A screen that fails to load is a missing old figure, not a 0 and not a failed report.
    const orNull = <T>(label: string, read: () => Promise<T | null>) => read().catch((error) => { logger.error(`Dual run: the ${label} figure failed`, { error }); return null })
    const [observations, settlementTotal, purchases, hpdi] = await Promise.all([
      repository.forPeriod(htxProfileId, code, from, to),
      orNull('settlement total', () => screens.settlementTotalVnd(period.period_id)),
      orNull('purchases', () => screens.purchasesTotal(period.date_from, period.date_to)),
      orNull('HPDI approval', () => screens.hpdiApproval()),
    ])
    const hpdiRate = hpdi ? ratioOf(hpdi.approved, hpdi.decided) : null
    const oldFigure: Record<string, string | null> = { 'leaf.net_kg': purchases?.net_kg ?? null, 'leaf.amount_vnd': purchases?.amount_vnd ?? null, 'settlement.period_total_vnd': settlementTotal,
      'ai.proposal_approval_rate': hpdiRate && hpdiRate.state === 'ok' ? hpdiRate.value : null }
    const notes: Record<string, string> = { 'settlement.period_total_vnd': PERIOD_TOTAL_NOTE, 'ai.proposal_approval_rate': APPROVAL_NOTE }
    return STORED_FOR_PERIOD.map(({ id, comparison }) => {
      const found = observations.find((o) => o.metric_id === id && o.version === 1)
      const old = comparison === 'no_old_figure' ? null : oldFigure[id]
      if (!found) {
        return reconcileRow({ id, version: 1 }, comparison, old, { state: 'missing', value: null, data_status: 'insufficient_evidence', detail: null },
          'Chưa có quan sát đã ghi cho kỳ này: chạy bộ ghi quan sát cho đúng các ngày của kỳ trước khi đối soát.')
      }
      return reconcileRow({ id, version: 1 }, comparison, old, { state: found.state, value: found.value, data_status: found.data_status, detail: found.detail }, notes[id] ?? null,
        { as_of: found.as_of.toISOString(), read_at: found.read_at, quality: found.quality })
    })
  }
}
