// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { DomainError, ForbiddenError, NotFoundError, ValidationError } from '@/domain/errors'
import { findMetric, MIN_AGENT_DECISIONS, ON_TIME_CLOSE_DAYS, type MetricRole, type MetricState } from '@/domain/metrics/catalog'
import { closedOnTime, closeToPaid, firstPass, openPayable, ratioOf } from '@/domain/metrics/formulas'
import { KNOWN_AGENTS } from '@/domain/agent/proposal'
import { isDataProvenance, type DataProvenance } from '@/domain/shared/data-provenance'
import type { MetricSource } from '@/domain/metrics/ports/MetricSource'
import { isRealDay, vnDayOf, vnDayStart } from '@/application/agent/campaign/vn-day'
import { logger } from '@/lib/logger'

const DAY_MS = 24 * 60 * 60 * 1000

/** Who asks: both come from the session (or the agent token), never from a parameter the caller chooses. */
export interface MetricCaller {
  htxProfileId: string
  role: MetricRole
  /** The packs the cooperative has enabled; absent or null when they are not known, which reads as a tea cooperative (as before packs existed). */
  packs?: readonly string[] | null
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

const notApplicable = (reason: string): Outcome => ({ state: 'na', value: null, numerator: null, denominator: null, detail: null, quality: { reason } })
/** `agent:<name>` of a built-in agent, in its stored (lower) case; a mini-app agent (`app:<id>`) has no scope of its own yet. */
const isAgentScope = (scope: string) => scope.startsWith('agent:') && (KNOWN_AGENTS as readonly string[]).includes(scope.slice('agent:'.length))

/** `sum / count` of a decimal text with four decimals, rounded half up, without a float (money in dollars has four decimals). */
function divideDecimal(sum: string, count: number): string {
  const [whole, frac = ''] = sum.split('.')
  const units = BigInt(whole + frac.padEnd(4, '0').slice(0, 4))
  const n = BigInt(count)
  const q = (units * BigInt(2) + n) / (BigInt(2) * n)
  return `${q / BigInt(10000)}.${(q % BigInt(10000)).toString().padStart(4, '0')}`
}

const ok = (value: string, quality: Record<string, unknown> = {}, detail: Record<string, unknown> | null = null): Outcome =>
  ({ state: 'ok', value, numerator: null, denominator: null, detail, quality })
const missing = (reason: string): Outcome => ({ state: 'missing', value: null, numerator: null, denominator: null, detail: null, quality: { reason } })

/**
 * `read` of the metric registry (WP16-02 section 2): the one place that turns a metric id and version into a number.
 * It computes live and returns `published: false`; it never writes (the source port has no write method), refuses a role
 * the metric is not for, and finds another cooperative's scope as not found.
 *
 * What follows `asOf` and what does not (a live read is a read of "now"; read a past `asOf` as approximate until stored
 * snapshots exist):
 * - `leaf.*` and `ticket.void_rate` follow the `period` days only; `asOf` is just the stamp on the reading.
 * - `payable.closed_unpaid_vnd` and `settlement.period_total_vnd` are always current: `paid_at` is not looked up in history.
 * - `payable.open_total_vnd` cuts the open tickets and advances at the Vietnam day of `asOf`, but the ledger balances and the
 *   paid state are current, so a past `asOf` mixes old slips with today's balances.
 * - `northstar` has no input.
 *
 * `provenance` says whether the cooperative's data is real, synthetic or without enough evidence. It is the caller's to state
 * (there is no default): it stamps every `ok` reading, and a reading that is not `ok` is always `insufficient_evidence`.
 */
export class MetricReader {
  constructor(private readonly source: MetricSource) {}

  async read(caller: MetricCaller, metricId: string, version: number, scope: string, period: MetricPeriod | null, asOf: Date, provenance: DataProvenance): Promise<MetricReading> {
    if (!isDataProvenance(provenance)) throw new ValidationError('Cần nêu dữ liệu là thật, tổng hợp hay chưa đủ bằng chứng.', 'METRIC_PROVENANCE_REQUIRED')
    const entry = findMetric(metricId, version)
    if (!entry) throw new NotFoundError('Chỉ số không tồn tại.')
    // Deny by default: a role the catalog does not list (including one it has never heard of) reads nothing.
    if (!entry.roles.includes(caller.role)) throw new ForbiddenError('Vai trò này không được xem chỉ số này.', 'METRIC_FORBIDDEN')
    if (entry.status !== 'active') throw new ValidationError('Công thức cũ chỉ để so sánh, chưa đọc được.', 'METRIC_NOT_READABLE')
    const ask: Ask = { htxProfileId: caller.htxProfileId, scope, period, asOf }
    const window = this.windowOf(metricId, period)
    let outcome: Outcome
    try {
      outcome = await this.compute(`${metricId}@${version}`, ask, window)
    } catch (error) {
      // A refusal or a not-found is the caller's answer; anything else is a source failure and is never turned into a 0.
      if (error instanceof DomainError) throw error
      logger.error(`Metric ${metricId}@${version} failed`, { error })
      outcome = { state: 'error', value: null, numerator: null, denominator: null, detail: null, quality: { error: 'SOURCE_ERROR' } }
    }
    const data_status: DataProvenance = outcome.state === 'ok' ? provenance : 'insufficient_evidence'
    return { metric_id: metricId, version, scope, period, as_of: asOf.toISOString(), ...outcome, data_status, published: false }
  }

  /** [from, to) as instants, for the metrics that sum a window; null for the others. */
  private windowOf(metricId: string, period: MetricPeriod | null): { from: Date; to: Date } | null {
    if (!metricId.startsWith('leaf.') && metricId !== 'ticket.void_rate' && metricId !== 'period_closed_on_time_rate') return null
    if (!period || !isRealDay(period.from) || !isRealDay(period.to) || period.from > period.to) {
      throw new ValidationError('Chỉ số này cần một khoảng ngày hợp lệ (từ ngày không sau đến ngày).', 'METRIC_PERIOD_REQUIRED')
    }
    return { from: vnDayStart(period.from), to: new Date(vnDayStart(period.to).getTime() + DAY_MS) }
  }

  private requireScope(scope: string, want: string) {
    if (scope !== want) throw new ValidationError(`Chỉ số này chỉ đọc theo phạm vi "${want}".`, 'METRIC_SCOPE_UNSUPPORTED')
  }

  /** The facts of the closed period in `period:<code>`; a period of another cooperative or one nobody made is not found. */
  private async closedPeriodFacts(htxProfileId: string, scope: string) {
    if (!scope.startsWith('period:') || scope.length === 'period:'.length) throw new ValidationError('Chỉ số này đọc theo phạm vi "period:<mã kỳ>".', 'METRIC_SCOPE_UNSUPPORTED')
    const facts = await this.source.periodFacts(htxProfileId, scope.slice('period:'.length))
    if (!facts) throw new NotFoundError('Kỳ quyết toán không tồn tại.')
    return { closed: facts.status === 'CLOSED' ? facts.closed_at : null, lines: facts.lines, nextPeriodClosed: facts.next_period_closed }
  }

  // Selected by id@version: a future version 2 never computes with the version 1 formula (it falls to the default and refuses).
  private async compute(key: string, ask: Ask, window: { from: Date; to: Date } | null): Promise<Outcome> {
    const { htxProfileId, scope } = ask
    const s = this.source
    switch (key) {
      case 'leaf.net_kg@1':
      case 'leaf.amount_vnd@1': {
        this.requireScope(scope, 'htx')
        const leaf = await s.leafBetween(htxProfileId, window!.from, window!.to)
        return ok(key === 'leaf.net_kg@1' ? leaf.net_kg : leaf.amount_vnd.toString(), { rows: leaf.tickets })
      }
      case 'ticket.void_rate@1': {
        this.requireScope(scope, 'htx')
        const counts = await s.ticketCounts(htxProfileId, window!.from, window!.to)
        const rate = ratioOf(counts.voided, counts.total)
        if (rate.state === 'missing') return missing('no ticket in the window')
        return { state: 'ok', value: rate.value, numerator: String(counts.voided), denominator: String(counts.total), detail: null, quality: { rows: counts.total } }
      }
      case 'payable.closed_unpaid_vnd@1': {
        this.requireScope(scope, 'htx')
        // Current state: the lines not paid now. `asOf` does not look back into the history of paid_at.
        return ok((await s.closedUnpaidVnd(htxProfileId)).toString())
      }
      case 'payable.open_total_vnd@1': {
        this.requireScope(scope, 'htx')
        // The cut is `weighed_at < asOf`: `collectSlips` cuts at the end of a Vietnam day, so the day asked for is the one of the last
        // millisecond before asOf (a snapshot at 00:00 VN of the next day counts that day and not the next). For a read of "now" it is today.
        const { closedUnpaidVnd: closed, households } = await s.openPayableInputs(htxProfileId, vnDayOf(new Date(ask.asOf.getTime() - 1)))
        const { totalVnd, parts } = openPayable(closed, households)
        return ok(totalVnd.toString(), { households: households.length }, Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v.toString()])))
      }
      case 'settlement.period_total_vnd@1': {
        if (!scope.startsWith('period:') || scope.length === 'period:'.length) throw new ValidationError('Chỉ số này đọc theo phạm vi "period:<mã kỳ>".', 'METRIC_SCOPE_UNSUPPORTED')
        const lines = await s.periodLines(htxProfileId, scope.slice('period:'.length))
        if (!lines) throw new NotFoundError('Kỳ quyết toán không tồn tại.')
        if (lines.status !== 'CLOSED') return missing('the period is not closed')
        return ok(lines.total_vnd.toString(), {}, { paid: lines.paid_vnd.toString(), unpaid: (lines.total_vnd - lines.paid_vnd).toString() })
      }
      case 'settlement.close_to_paid_hours@1': {
        const facts = await this.closedPeriodFacts(htxProfileId, scope)
        if (!facts.closed) return missing('the period is not closed')
        const wait = closeToPaid(facts.closed, facts.lines)
        if (wait.state === 'missing') return { ...missing('no line is paid yet'), quality: { reason: 'no line is paid yet', censored: wait.censored } }
        return ok(wait.median, { paid_lines: wait.n, censored: wait.censored }, { p90: wait.p90 })
      }
      case 'settlement.line_first_pass_rate@1': {
        const facts = await this.closedPeriodFacts(htxProfileId, scope)
        if (!facts.closed) return missing('the period is not closed')
        const pass = firstPass(facts.lines)
        if (pass.ratio.state === 'missing') return missing('no line with leaf in the period')
        return { state: 'ok', value: pass.ratio.value, numerator: String(pass.passed), denominator: String(pass.lines), detail: { failed_by: pass.failed_by, zero_payable_lines: pass.zero_payable_lines }, quality: { rows: pass.lines, unpaid_lines: facts.lines.filter((l) => l.payable_vnd > BigInt(0) && !l.paid_at).length, adjustments_open: !facts.nextPeriodClosed } }
      }
      case 'period_closed_on_time_rate@1': {
        this.requireScope(scope, 'htx')
        const periods = await s.periodsEnding(htxProfileId, ask.period!.from, ask.period!.to)
        const closing = closedOnTime(periods, ask.asOf, ON_TIME_CLOSE_DAYS)
        if (closing.ratio.state === 'missing') return missing('no period ended in the window, or none is due yet')
        const total = closing.on_time + closing.late_closed + closing.open_overdue
        return { state: 'ok', value: closing.ratio.value, numerator: String(closing.on_time), denominator: String(total), detail: { late_closed: closing.late_closed, open_overdue: closing.open_overdue, days: ON_TIME_CLOSE_DAYS }, quality: { rows: periods.length } }
      }
      case 'ai.proposal_approval_rate@1': {
        this.requireScope(scope, 'htx')
        // Not applicable, rather than missing, for a cooperative with no agent switched on (WP16-02 section 4).
        if (!(await s.agentEnabled(htxProfileId))) return { state: 'na', value: null, numerator: null, denominator: null, detail: null, quality: { reason: 'no agent enabled' } }
        // The registry's own window [asOf - 28 days, asOf), from `asOf`; A10 and HPDI keep theirs (PO decision, item 11).
        const { decided, approved } = await s.humanDecisions(htxProfileId, new Date(ask.asOf.getTime() - 28 * DAY_MS), ask.asOf)
        const rate = ratioOf(approved, decided)
        if (rate.state === 'missing') return missing('no decision by a person in the window')
        return { state: 'ok', value: rate.value, numerator: String(approved), denominator: String(decided), detail: null, quality: { rows: decided } }
      }
      case 'ai.proposal_approval_rate@2': {
        this.requireScope(scope, 'htx')
        if (!(await s.agentEnabled(htxProfileId))) return notApplicable('no agent enabled')
        const { decided, approved } = await s.agentDecisions(htxProfileId, new Date(ask.asOf.getTime() - 28 * DAY_MS), ask.asOf)
        // Below the minimum a rate is not stated: it would read as a trend that is not there.
        if (decided < MIN_AGENT_DECISIONS) return { ...missing('below_minimum_decisions'), detail: { decisions: decided, threshold: MIN_AGENT_DECISIONS }, quality: { reason: 'below_minimum_decisions', rows: decided } }
        const rate = ratioOf(approved, decided)
        if (rate.state === 'missing') return missing('no decision on an agent proposal in the window')
        return { state: 'ok', value: rate.value, numerator: String(approved), denominator: String(decided), detail: null, quality: { rows: decided } }
      }
      case 'ai.execution_success_rate@1': {
        this.requireScope(scope, 'htx')
        if (!(await s.agentEnabled(htxProfileId))) return notApplicable('no agent enabled')
        const { run, ok: succeeded } = await s.agentExecutions(htxProfileId, new Date(ask.asOf.getTime() - 28 * DAY_MS), ask.asOf)
        const rate = ratioOf(succeeded, run)
        if (rate.state === 'missing') return missing('no agent proposal reached execution in the window')
        return { state: 'ok', value: rate.value, numerator: String(succeeded), denominator: String(run), detail: null, quality: { rows: run } }
      }
      case 'ai.cost_per_outcome@1': {
        if (scope !== 'htx' && !isAgentScope(scope)) throw new ValidationError('Chỉ số này đọc theo phạm vi "htx" hoặc "agent:<tên>".', 'METRIC_SCOPE_UNSUPPORTED')
        // Not applicable for a cooperative with no agent switched on, as for the two rates above (not a daily `missing` with a wasted spend of 0).
        if (!(await s.agentEnabled(htxProfileId))) return notApplicable('no agent enabled')
        const { costUsd, unknownCostRuns, achieved } = await s.agentCostAndOutcomes(htxProfileId, scope, new Date(ask.asOf.getTime() - 28 * DAY_MS), ask.asOf)
        const infra = { infra_cost: 'not_included' }
        // One run without a price makes the whole sum unknown: a lower bound shown as a cost would be a lie.
        if (unknownCostRuns > 0) return { ...missing('unpriced_model'), detail: { ...infra, unknown_cost_runs: unknownCostRuns }, quality: { reason: 'unpriced_model', unknown_cost_runs: unknownCostRuns } }
        // Nothing achieved: the spend is wasted, and a rate over zero is never made.
        if (achieved === 0) return { ...missing('nothing_achieved'), detail: { ...infra, wasted_spend_usd: costUsd }, quality: { reason: 'nothing_achieved' } }
        return { state: 'ok', value: divideDecimal(costUsd, achieved), numerator: null, denominator: null, detail: { ...infra, cost_usd: costUsd, achieved }, quality: { rows: achieved } }
      }
      case 'northstar.settlement_line_ok_rate@1':
        // The count of households by the external ledger (D_ext) does not exist: never a rate of the system alone.
        return { state: 'na', value: null, numerator: null, denominator: null, detail: null, quality: { reason: 'D_ext missing' } }
      default:
        // A version this class has no formula for refuses, never guesses.
        throw new ValidationError('Chỉ số này chưa có bộ đọc.', 'METRIC_NOT_READABLE')
    }
  }
}
