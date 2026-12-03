// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { DomainError, ForbiddenError, NotFoundError, ValidationError } from '@/domain/errors'
import { findMetric, type MetricRole, type MetricState } from '@/domain/metrics/catalog'
import { openPayable, ratioOf } from '@/domain/metrics/formulas'
import type { DataProvenance } from '@/domain/shared/data-provenance'
import type { MetricSource } from '@/domain/metrics/ports/MetricSource'
import { isRealDay, vnDayOf, vnDayStart } from '@/application/agent/campaign/vn-day'
import { logger } from '@/lib/logger'

const DAY_MS = 24 * 60 * 60 * 1000

/** Who asks: both come from the session (or the agent token), never from a parameter the caller chooses. */
export interface MetricCaller {
  htxProfileId: string
  role: MetricRole
}

/** Inclusive Vietnam days `YYYY-MM-DD`. */
export interface MetricPeriod {
  from: string
  to: string
}

export interface MetricReading {
  metric_id: string
  version: number
  scope: string
  period: MetricPeriod | null
  as_of: string
  state: MetricState
  /** Real, synthetic or without enough evidence; a figure that is missing, n/a or failed never claims more than the last. */
  data_status: DataProvenance
  /** Decimal string; null unless the state is `ok`. Money in whole dong, weight in kg to one decimal, a rate to four decimals. */
  value: string | null
  numerator: string | null
  denominator: string | null
  detail: Record<string, unknown> | null
  quality: Record<string, unknown>
  /** Always false: this is a live computation. It is not stored and is not a published snapshot. */
  published: false
}

type Outcome = Pick<MetricReading, 'state' | 'value' | 'numerator' | 'denominator' | 'detail' | 'quality'>
interface Ask {
  htxProfileId: string
  scope: string
  period: MetricPeriod | null
  asOf: Date
}

const ok = (value: string, quality: Record<string, unknown> = {}, detail: Record<string, unknown> | null = null): Outcome =>
  ({ state: 'ok', value, numerator: null, denominator: null, detail, quality })
const missing = (reason: string): Outcome => ({ state: 'missing', value: null, numerator: null, denominator: null, detail: null, quality: { reason } })

/**
 * `read` of the metric registry (WP16-02 section 2): the one place that turns a metric id and version into a number.
 * It computes live and returns `published: false`; it never writes (the source port has no write method), refuses a role
 * the metric is not for, and finds another cooperative's scope as not found.
 */
export class MetricReader {
  constructor(private readonly source: MetricSource) {}

  async read(caller: MetricCaller, metricId: string, version: number, scope: string, period: MetricPeriod | null, asOf: Date): Promise<MetricReading> {
    const entry = findMetric(metricId, version)
    if (!entry) throw new NotFoundError('Chỉ số không tồn tại.')
    // Deny by default: a role the catalog does not list (including one it has never heard of) reads nothing.
    if (!entry.roles.includes(caller.role)) throw new ForbiddenError('Vai trò này không được xem chỉ số này.', 'METRIC_FORBIDDEN')
    if (entry.status !== 'active') throw new ValidationError('Công thức cũ chỉ để so sánh, chưa đọc được.', 'METRIC_NOT_READABLE')
    const ask: Ask = { htxProfileId: caller.htxProfileId, scope, period, asOf }
    const window = this.windowOf(metricId, period)
    let outcome: Outcome
    try {
      outcome = await this.compute(metricId, ask, window)
    } catch (error) {
      // A refusal or a not-found is the caller's answer; anything else is a source failure and is never turned into a 0.
      if (error instanceof DomainError) throw error
      logger.error(`Metric ${metricId}@${version} failed`, { error })
      outcome = { state: 'error', value: null, numerator: null, denominator: null, detail: null, quality: { error: 'SOURCE_ERROR' } }
    }
    const data_status = outcome.state === 'ok' ? entry.dataStatus : 'insufficient_evidence'
    return { metric_id: metricId, version, scope, period, as_of: asOf.toISOString(), ...outcome, data_status, published: false }
  }

  /** [from, to) as instants, for the metrics that sum a window; null for the others. */
  private windowOf(metricId: string, period: MetricPeriod | null): { from: Date; to: Date } | null {
    if (!metricId.startsWith('leaf.') && metricId !== 'ticket.void_rate') return null
    if (!period || !isRealDay(period.from) || !isRealDay(period.to) || period.from > period.to) {
      throw new ValidationError('Chỉ số này cần một khoảng ngày hợp lệ (từ ngày không sau đến ngày).', 'METRIC_PERIOD_REQUIRED')
    }
    return { from: vnDayStart(period.from), to: new Date(vnDayStart(period.to).getTime() + DAY_MS) }
  }

  private requireScope(scope: string, want: string) {
    if (scope !== want) throw new ValidationError(`Chỉ số này chỉ đọc theo phạm vi "${want}".`, 'METRIC_SCOPE_UNSUPPORTED')
  }

  private async compute(metricId: string, ask: Ask, window: { from: Date; to: Date } | null): Promise<Outcome> {
    const { htxProfileId, scope } = ask
    const s = this.source
    switch (metricId) {
      case 'leaf.net_kg':
      case 'leaf.amount_vnd': {
        this.requireScope(scope, 'htx')
        const leaf = await s.leafBetween(htxProfileId, window!.from, window!.to)
        return ok(metricId === 'leaf.net_kg' ? leaf.net_kg : leaf.amount_vnd.toString(), { rows: leaf.tickets })
      }
      case 'ticket.void_rate': {
        this.requireScope(scope, 'htx')
        const counts = await s.ticketCounts(htxProfileId, window!.from, window!.to)
        const rate = ratioOf(counts.voided, counts.total)
        if (rate.state === 'missing') return missing('no ticket in the window')
        return { state: 'ok', value: rate.value, numerator: String(counts.voided), denominator: String(counts.total), detail: null, quality: { rows: counts.total } }
      }
      case 'payable.closed_unpaid_vnd': {
        this.requireScope(scope, 'htx')
        // Current state: the lines not paid now. `asOf` does not look back into the history of paid_at.
        return ok((await s.closedUnpaidVnd(htxProfileId)).toString())
      }
      case 'payable.open_total_vnd': {
        this.requireScope(scope, 'htx')
        const [closed, households] = await Promise.all([s.closedUnpaidVnd(htxProfileId), s.openHouseholds(htxProfileId, vnDayOf(ask.asOf))])
        const { totalVnd, parts } = openPayable(closed, households)
        return ok(totalVnd.toString(), { households: households.length }, Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v.toString()])))
      }
      case 'settlement.period_total_vnd': {
        if (!scope.startsWith('period:') || scope.length === 'period:'.length) throw new ValidationError('Chỉ số này đọc theo phạm vi "period:<mã kỳ>".', 'METRIC_SCOPE_UNSUPPORTED')
        const lines = await s.periodLines(htxProfileId, scope.slice('period:'.length))
        if (!lines) throw new NotFoundError('Kỳ quyết toán không tồn tại.')
        if (lines.status !== 'CLOSED') return missing('the period is not closed')
        return ok(lines.total_vnd.toString(), {}, { paid: lines.paid_vnd.toString(), unpaid: (lines.total_vnd - lines.paid_vnd).toString() })
      }
      case 'northstar.settlement_line_ok_rate':
        // The count of households by the external ledger (D_ext) does not exist: never a rate of the system alone.
        return { state: 'na', value: null, numerator: null, denominator: null, detail: null, quality: { reason: 'D_ext missing' } }
      default:
        // shortcut: the reader of these three comes with the observation writers of WP16-03; until then it refuses, never guesses.
        throw new ValidationError('Chỉ số này chưa có bộ đọc.', 'METRIC_NOT_READABLE')
    }
  }
}
