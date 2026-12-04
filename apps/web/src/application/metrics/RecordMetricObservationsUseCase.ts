// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { createHash } from 'node:crypto'
import { DomainError, ForbiddenError, ValidationError } from '@/domain/errors'
import { METRIC_CATALOG, ON_TIME_CLOSE_DAYS, type MetricCatalogEntry } from '@/domain/metrics/catalog'
import { MetricFigureBusyError, type MetricObservationRepository } from '@/domain/metrics/ports/MetricObservationRepository'
import type { MetricSource, PeriodClosing } from '@/domain/metrics/ports/MetricSource'
import type { DataQualityIssueRepository } from '@/domain/data-quality/ports/DataQualityIssueRepository'
import { dqRule, DQ_SNAPSHOT_MISMATCH, DQ_SOURCE_ERROR } from '@/domain/data-quality/rules'
import { isTeaOrUnknown } from '@/domain/packs/tea-scope'
import { metricRecordId } from '@/domain/metrics/quality'
import { isDataProvenance, type DataProvenance } from '@/domain/shared/data-provenance'
import { isMetricShadowEnabled } from '@/lib/flags/metric-shadow'
import { isRealDay, vnDayOf, vnDayStart } from '@/application/agent/campaign/vn-day'
import { logger } from '@/lib/logger'
import type { MetricCaller, MetricPeriod, MetricReader } from './MetricReader'

const DAY_MS = 24 * 60 * 60 * 1000
const ON_TIME_ID = 'period_closed_on_time_rate'
/** An instant figure is read from the current state, so it is stored only within this long after its `as_of`. */
const INSTANT_MAX_LAG_MS = DAY_MS
/** The longest window one call may cover. */
export const MAX_WINDOW_DAYS = 400
/** The daily job also revisits the periods closed within this many days: a line paid later is a superseding row. */
const REVISIT_CLOSED_DAYS = 90

export interface RecordResult {
  window: MetricPeriod
  as_of: string
  /** First rows added by this run. */
  inserted: number
  /** Already stored with the same figures by an earlier run; left as it was. */
  existing: number
  /** Rows added because the source changed after the first row (a settlement line paid later): they name the row they replace. */
  superseded: { metric_id: string; scope_key: string; previous_id: string }[]
  /** The same key already holds other figures. Nothing was written: that is a formula or source incident to look at, never corrected here. */
  changed: { metric_id: string; scope_key: string; stored_hash: string; new_hash: string }[]
  /** Not stored: `pack_not_enabled` (a tea figure of a cooperative known not to have `tea-core`), `error` (the source failed, so a later run can try again), `busy` (the lock wait of the figure ran out; the next run repairs it), `not_due`, `too_late`, or a refusal of the reader. */
  not_stored: { metric_id: string; scope: string; reason: string }[]
  /** Data quality items this run filed (an item already open for the figure is not listed again): `DQ-VAL-06` for a failed reading, `DQ-VAL-07` for a changed figure. */
  issues_filed: { rule_id: string; metric_id: string; scope: string }[]
}

interface Job {
  entry: MetricCatalogEntry
  scope: string
  period: MetricPeriod | null
  readAsOf: Date
  rowFrom: Date
  rowTo: Date
  rowAsOf: Date
  /** A settlement figure of one period: a later run whose figures differ adds a superseding row instead of being refused. */
  supersedable: boolean
  /** The figure is final only from this instant on. */
  notBefore?: Date
}

/**
 * The observation writer of WP16-03 (shadow): reads every active definition through `MetricReader` and appends one row per figure
 * to `core.metric_observations`. Nothing the Dashboard or A10 shows reads these rows. A first row is never changed (the table
 * refuses it); a second run with the same figures adds nothing (the table's unique key, `ON CONFLICT DO NOTHING`).
 *
 * `as_of` follows the design (WP16-02 section 2): a daily snapshot is stamped 00:00 Vietnam time of the NEXT day and every window
 * is half open [from, to). A settlement metric is keyed by its period (`period:<code>`) and, in its first row, by the period's
 * `closed_at`. When a later run finds other figures for it (a line was paid), it adds a row with `as_of` = that run's read time that
 * names the row it supersedes; while a line is still unpaid the figure is marked `quality.provisional`.
 *
 * What is not stored, and why: an `error` reading (the key would be taken for good, so no retry could replace it); an instant figure
 * (payables) more than a day after its `as_of`, because it reads the current state (`too_late`); `period_closed_on_time_rate` before
 * its last deadline, because it is final only then (`not_due`), and it is read as of that deadline so the value never depends on when
 * the job ran. `missing` and `na` are stored with a null value: never 0.
 * Same key, other figures, and not a settlement metric: nothing is written and the pair of hashes is returned in `changed`.
 */
export class RecordMetricObservationsUseCase {
  constructor(
    private readonly reader: MetricReader,
    private readonly source: MetricSource,
    private readonly repository: MetricObservationRepository,
    private readonly now: () => Date = () => new Date(),
    /** Optional: without it nothing is filed. A failure to file is logged and never fails the run. */
    private readonly issues?: DataQualityIssueRepository,
  ) {}

  /** The manager's route: one closed window of Vietnam days. */
  async execute(caller: MetricCaller, window: MetricPeriod, provenance: DataProvenance, publishedBy: string): Promise<RecordResult | null> {
    if (!this.allowed(caller, provenance)) return null
    if (!isRealDay(window.from) || !isRealDay(window.to) || window.from > window.to) throw new ValidationError('Cần một khoảng ngày hợp lệ (từ ngày không sau đến ngày).', 'METRIC_PERIOD_REQUIRED')
    if ((vnDayStart(window.to).getTime() - vnDayStart(window.from).getTime()) / DAY_MS >= MAX_WINDOW_DAYS) throw new ValidationError(`Khoảng ngày tối đa là ${MAX_WINDOW_DAYS} ngày.`, 'METRIC_WINDOW_TOO_LONG')
    const now = this.now()
    if (window.to >= vnDayOf(now)) throw new ValidationError('Chỉ ghi cho khoảng ngày đã khép: ngày cuối phải trước hôm nay.', 'METRIC_WINDOW_NOT_CLOSED')
    const periods = (await this.source.periodsEnding(caller.htxProfileId, window.from, window.to)).filter(isClosed)
    const jobs = [...this.windowJobs(caller, window), ...this.periodJobs(caller, periods), ...this.onTimeJobs(caller, window)]
    return this.run(caller, window, jobs, provenance, publishedBy, now)
  }

  /**
   * The scheduler's daily run, for the cooperative of the agent token: yesterday's window figures, the settlement figures of the
   * periods closed in the last 90 days (a new closing, or a line paid since the last run), and the on-time rate of the periods
   * whose last deadline has just passed (the periods that ended four days ago).
   */
  async executeDaily(caller: MetricCaller, provenance: DataProvenance, publishedBy: string): Promise<RecordResult | null> {
    if (!this.allowed(caller, provenance)) return null
    const now = this.now()
    const today = vnDayStart(vnDayOf(now))
    const yesterday = vnDayOf(new Date(today.getTime() - 1))
    const dueDay = vnDayOf(new Date(today.getTime() - 4 * DAY_MS))
    const window = { from: yesterday, to: yesterday }
    const closed = (await this.source.periodsClosedSince(caller.htxProfileId, new Date(now.getTime() - REVISIT_CLOSED_DAYS * DAY_MS))).filter(isClosed)
    const jobs = [...this.windowJobs(caller, window), ...this.periodJobs(caller, closed), ...this.onTimeJobs(caller, { from: dueDay, to: dueDay })]
    return this.run(caller, window, jobs, provenance, publishedBy, now)
  }

  private allowed(caller: MetricCaller, provenance: DataProvenance): boolean {
    if (!isMetricShadowEnabled()) return false
    if (caller.role !== 'manager') throw new ForbiddenError('Chỉ quản lý được ghi quan sát chỉ số.', 'METRIC_FORBIDDEN')
    if (!isDataProvenance(provenance)) throw new ValidationError('Cần nêu dữ liệu là thật, tổng hợp hay chưa đủ bằng chứng.', 'METRIC_PROVENANCE_REQUIRED')
    return true
  }

  private active(caller: MetricCaller) {
    return METRIC_CATALOG.filter((m) => m.status === 'active' && m.roles.includes(caller.role))
  }

  /** The figures of a window: [from, to) of days, the instants at its end, and the 28 days before its end. */
  private windowJobs(caller: MetricCaller, window: MetricPeriod): Job[] {
    const from = vnDayStart(window.from)
    const asOf = new Date(vnDayStart(window.to).getTime() + DAY_MS)
    return this.active(caller).flatMap((entry): Job[] => {
      if (entry.id === ON_TIME_ID) return []
      const base = { entry, scope: 'htx', readAsOf: asOf, rowAsOf: asOf, supersedable: false }
      switch (entry.window) {
        case 'window': return [{ ...base, period: window, rowFrom: from, rowTo: asOf }]
        case 'instant': return [{ ...base, period: null, rowFrom: asOf, rowTo: asOf }]
        case 'rolling_28d': return [{ ...base, period: null, rowFrom: new Date(asOf.getTime() - 28 * DAY_MS), rowTo: asOf }]
        default: return []
      }
    })
  }

  private periodJobs(caller: MetricCaller, periods: PeriodClosing[]): Job[] {
    return periods.flatMap((p) => this.active(caller).filter((e) => e.window === 'period').map((entry): Job => ({
      entry, scope: `period:${p.code}`, period: null, readAsOf: p.closed_at!, rowFrom: p.closed_at!, rowTo: p.closed_at!, rowAsOf: p.closed_at!, supersedable: true,
    })))
  }

  /** Final only after the last deadline (the end of the window's last day plus K days); read as of that instant. */
  private onTimeJobs(caller: MetricCaller, window: MetricPeriod): Job[] {
    const entry = this.active(caller).find((e) => e.id === ON_TIME_ID)
    if (!entry) return []
    const deadline = new Date(vnDayStart(window.to).getTime() + (1 + ON_TIME_CLOSE_DAYS) * DAY_MS)
    return [{ entry, scope: 'htx', period: window, readAsOf: deadline, rowFrom: vnDayStart(window.from), rowTo: new Date(vnDayStart(window.to).getTime() + DAY_MS), rowAsOf: deadline, supersedable: false, notBefore: deadline }]
  }

  private async run(caller: MetricCaller, window: MetricPeriod, jobs: Job[], provenance: DataProvenance, publishedBy: string, now: Date): Promise<RecordResult> {
    const asOf = new Date(vnDayStart(window.to).getTime() + DAY_MS)
    const result: RecordResult = { window, as_of: asOf.toISOString(), inserted: 0, existing: 0, superseded: [], changed: [], not_stored: [], issues_filed: [] }
    const skip = (job: Job, reason: string) => result.not_stored.push({ metric_id: job.entry.id, scope: job.scope, reason })
    // Filing is an addition to the run: it never changes what is stored, and a failure of it is logged, never thrown.
    const file = async (ruleId: string, job: Job, dataStatus: DataProvenance, detail: Record<string, unknown> | null) => {
      if (!this.issues) return
      const rule = dqRule(ruleId)
      try {
        const filed = await this.issues.file({
          htx_profile_id: caller.htxProfileId, rule_id: rule.id, severity: rule.severity, owner_role: rule.owner_role,
          source_table: 'core.metric_observations', source_record_id: metricRecordId(job.entry.id, job.entry.version, job.scope, job.rowFrom, job.rowTo), data_status: dataStatus, detail,
        })
        if (filed.filed) result.issues_filed.push({ rule_id: rule.id, metric_id: job.entry.id, scope: job.scope })
      } catch (error) {
        logger.error('Data quality issue not filed', { rule: rule.id, metric: job.entry.id, scope: job.scope, error: error instanceof Error ? error.message : String(error) })
      }
    }
    for (const job of jobs) {
      if (job.entry.pack === 'tea-core' && !isTeaOrUnknown(caller.packs)) { skip(job, 'pack_not_enabled'); continue }
      if (job.notBefore && now.getTime() < job.notBefore.getTime()) { skip(job, 'not_due'); continue }
      if (job.entry.window === 'instant' && now.getTime() - job.rowAsOf.getTime() > INSTANT_MAX_LAG_MS) { skip(job, 'too_late'); continue }
      // A supersedable figure is stamped with the clock just before its own read, not the run's start: a slow run that reads a fresher source is not dropped.
      // Taken before the read, so it is an upper bound on what the run could have seen: two runs can still invert inside that gap until the next run.
      const readAt = job.supersedable ? this.now() : now
      let reading
      try {
        reading = await this.reader.read(caller, job.entry.id, job.entry.version, job.scope, job.period, job.readAsOf, provenance)
      } catch (error) {
        if (!(error instanceof DomainError)) throw error
        skip(job, (error as { code?: string }).code ?? error.name)
        continue
      }
      if (reading.state === 'error') {
        logger.info('Metric reading not stored', { metric: job.entry.id, scope: job.scope, state: reading.state })
        skip(job, 'error')
        await file(DQ_SOURCE_ERROR, job, provenance, { error: reading.quality.error ?? null })
        continue
      }
      const provisional = Number(reading.quality.censored ?? 0) > 0 || Number(reading.quality.unpaid_lines ?? 0) > 0 || reading.quality.adjustments_open === true
      const quality = { ...reading.quality, ...(provisional ? { provisional: true } : {}) }
      // shortcut: the hash covers the figures read, not the ids of the source rows; upgrade when the snapshot must prove its inputs.
      const hash = createHash('sha256').update(JSON.stringify([reading.metric_id, reading.version, reading.scope, reading.value, reading.numerator, reading.denominator, reading.detail, quality])).digest('hex')
      const row = {
        htx_profile_id: caller.htxProfileId, metric_id: reading.metric_id, version: reading.version, scope_key: reading.scope,
        period_from: job.rowFrom, period_to: job.rowTo, as_of: job.rowAsOf, published_by: publishedBy,
        value: reading.value, numerator: reading.numerator, denominator: reading.denominator, state: reading.state, data_status: reading.data_status,
        detail: reading.detail, quality,
        source_ref: { reader: 'MetricReader', formula_ref: `${reading.metric_id}@${reading.version}`, read_at: readAt.toISOString() },
        source_hash: hash, supersedes_id: null as string | null,
      }
      const changed = async (stored: string) => {
        result.changed.push({ metric_id: row.metric_id, scope_key: row.scope_key, stored_hash: stored, new_hash: hash })
        logger.warn('Metric key holds other figures: not written', { metric: row.metric_id, scope: row.scope_key, stored_hash: stored, new_hash: hash })
        await file(DQ_SNAPSHOT_MISMATCH, job, provenance, { stored_hash: stored, new_hash: hash })
      }
      if (job.supersedable) {
        // The source may have changed after the first row (a line paid): a new row as of this read names the one it replaces.
        let outcome
        try {
          outcome = await this.repository.appendSuperseding(row, readAt)
        } catch (error) {
          // A lock wait that timed out (the repository's busy error; P2028, an expired transaction, is the same for the caller) is this figure's `not_stored` entry, not the run's incident: the others are still written and the next run repairs it.
          if (!(error instanceof MetricFigureBusyError) && (error as { code?: string }).code !== 'P2028') throw error
          skip(job, 'busy')
          logger.warn('Metric figure busy: lock wait timed out, not written', { metric: row.metric_id, scope: row.scope_key })
          continue
        }
        if (outcome.kind === 'inserted') result.inserted += 1
        else if (outcome.kind === 'existing') result.existing += 1
        else if (outcome.kind === 'superseded') result.superseded.push({ metric_id: row.metric_id, scope_key: row.scope_key, previous_id: outcome.previous_id })
        else await changed(outcome.stored_hash)
        continue
      }
      const added = await this.repository.append(row)
      if (added.added) result.inserted += 1
      else if (added.stored_hash === hash) result.existing += 1
      else await changed(added.stored_hash)
    }
    return result
  }
}

const isClosed = (p: PeriodClosing) => p.status === 'CLOSED' && p.closed_at !== null
