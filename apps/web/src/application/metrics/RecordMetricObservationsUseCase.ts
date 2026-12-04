// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { createHash } from 'node:crypto'
import { DomainError, ForbiddenError, ValidationError } from '@/domain/errors'
import { METRIC_CATALOG, type MetricCatalogEntry } from '@/domain/metrics/catalog'
import type { MetricObservationRepository } from '@/domain/metrics/ports/MetricObservationRepository'
import type { MetricSource } from '@/domain/metrics/ports/MetricSource'
import { isDataProvenance, type DataProvenance } from '@/domain/shared/data-provenance'
import { isMetricShadowEnabled } from '@/lib/flags/metric-shadow'
import { endOfVnDay } from '@/domain/shared/local-day'
import { isRealDay, vnDayOf, vnDayStart } from '@/application/agent/campaign/vn-day'
import { logger } from '@/lib/logger'
import type { MetricCaller, MetricPeriod, MetricReader } from './MetricReader'

const DAY_MS = 24 * 60 * 60 * 1000

export interface RecordResult {
  window: MetricPeriod
  as_of: string
  inserted: number
  /** Already stored under the same key by an earlier run; left as it was. */
  existing: number
  /** Readings that were not stored: a failed source (so a later run can try again) or a metric with no figure to give (`na`). */
  not_stored: { metric_id: string; scope: string; reason: string }[]
}

interface Job {
  entry: MetricCatalogEntry
  scope: string
  period: MetricPeriod | null
  readAsOf: Date
  rowFrom: Date
  rowTo: Date
  rowAsOf: Date
}

/**
 * The observation writer of WP16-03 (shadow): for one cooperative and one closed window of Vietnam days it reads every active
 * definition through `MetricReader` and appends one row per figure to `core.metric_observations`. Run it twice and the second run
 * adds nothing (the table's unique key, `ON CONFLICT DO NOTHING`); a stored row is never changed (the table refuses it).
 * Nothing the Dashboard or A10 shows reads these rows.
 *
 * What a row is keyed by: `as_of` is the last millisecond of the window's last day, so the registry's day cut is that day; a
 * settlement metric is keyed by its period (`period:<code>`) and by the period's `closed_at`, whatever window found it. An
 * instant metric (payables) reads the current state: a run long after `as_of` marks the row `quality.approximate`.
 *
 * A reading that is not `ok` but is a real absence (`missing`) is stored with a null value and `insufficient_evidence`, never 0.
 * A reading that failed (`error`) is NOT stored: the key would then be taken for good and a retry could not replace it.
 */
export class RecordMetricObservationsUseCase {
  constructor(
    private readonly reader: MetricReader,
    private readonly source: MetricSource,
    private readonly repository: MetricObservationRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(caller: MetricCaller, window: MetricPeriod, provenance: DataProvenance, publishedBy: string): Promise<RecordResult | null> {
    if (!isMetricShadowEnabled()) return null
    if (caller.role !== 'manager') throw new ForbiddenError('Chỉ quản lý được ghi quan sát chỉ số.', 'METRIC_FORBIDDEN')
    if (!isDataProvenance(provenance)) throw new ValidationError('Cần nêu dữ liệu là thật, tổng hợp hay chưa đủ bằng chứng.', 'METRIC_PROVENANCE_REQUIRED')
    if (!isRealDay(window.from) || !isRealDay(window.to) || window.from > window.to) throw new ValidationError('Cần một khoảng ngày hợp lệ (từ ngày không sau đến ngày).', 'METRIC_PERIOD_REQUIRED')
    const now = this.now()
    if (window.to >= vnDayOf(now)) throw new ValidationError('Chỉ ghi cho khoảng ngày đã khép: ngày cuối phải trước hôm nay.', 'METRIC_WINDOW_NOT_CLOSED')

    const asOf = endOfVnDay(window.to)
    const result: RecordResult = { window, as_of: asOf.toISOString(), inserted: 0, existing: 0, not_stored: [] }
    for (const job of await this.plan(caller, window, asOf)) {
      let reading
      try {
        reading = await this.reader.read(caller, job.entry.id, job.entry.version, job.scope, job.period, job.readAsOf, provenance)
      } catch (error) {
        if (!(error instanceof DomainError)) throw error
        result.not_stored.push({ metric_id: job.entry.id, scope: job.scope, reason: (error as { code?: string }).code ?? error.name })
        continue
      }
      if (reading.state !== 'ok' && reading.state !== 'missing') {
        logger.info('Metric reading not stored', { metric: job.entry.id, scope: job.scope, state: reading.state })
        result.not_stored.push({ metric_id: job.entry.id, scope: job.scope, reason: reading.state })
        continue
      }
      const late = job.entry.window === 'instant' && now.getTime() - job.rowAsOf.getTime() > DAY_MS
      const quality = { ...reading.quality, ...(late ? { approximate: true } : {}) }
      // shortcut: the hash covers the figures read, not the ids of the source rows; upgrade when the snapshot must prove its inputs.
      const hash = createHash('sha256').update(JSON.stringify([reading.metric_id, reading.version, reading.scope, reading.value, reading.numerator, reading.denominator, reading.detail, quality])).digest('hex')
      const added = await this.repository.appendIfAbsent({
        htx_profile_id: caller.htxProfileId,
        metric_id: reading.metric_id,
        version: reading.version,
        scope_key: reading.scope,
        period_from: job.rowFrom,
        period_to: job.rowTo,
        as_of: job.rowAsOf,
        published_by: publishedBy,
        value: reading.value,
        numerator: reading.numerator,
        denominator: reading.denominator,
        state: reading.state,
        data_status: reading.data_status,
        detail: reading.detail,
        quality,
        source_ref: { reader: 'MetricReader', formula_ref: `${reading.metric_id}@${reading.version}`, read_at: now.toISOString() },
        source_hash: hash,
      })
      if (added) result.inserted += 1
      else result.existing += 1
    }
    return result
  }

  private async plan(caller: MetricCaller, window: MetricPeriod, asOf: Date): Promise<Job[]> {
    const from = vnDayStart(window.from)
    const to = new Date(vnDayStart(window.to).getTime() + DAY_MS)
    const active = METRIC_CATALOG.filter((m) => m.status === 'active' && m.roles.includes(caller.role))
    // Only periods the cooperative closed with a closing time; a draft has no settlement figure to store.
    const closed = (await this.source.periodsEnding(caller.htxProfileId, window.from, window.to)).flatMap((p) => (p.status === 'CLOSED' && p.closed_at ? [{ code: p.code, closedAt: p.closed_at }] : []))
    return active.flatMap((entry): Job[] => {
      switch (entry.window) {
        case 'window':
          return [{ entry, scope: 'htx', period: window, readAsOf: asOf, rowFrom: from, rowTo: to, rowAsOf: asOf }]
        case 'instant':
          return [{ entry, scope: 'htx', period: null, readAsOf: asOf, rowFrom: asOf, rowTo: asOf, rowAsOf: asOf }]
        case 'rolling_28d':
          return [{ entry, scope: 'htx', period: null, readAsOf: asOf, rowFrom: new Date(asOf.getTime() - 28 * DAY_MS), rowTo: asOf, rowAsOf: asOf }]
        case 'period':
          return closed.map((p) => ({ entry, scope: `period:${p.code}`, period: null, readAsOf: p.closedAt, rowFrom: p.closedAt, rowTo: p.closedAt, rowAsOf: p.closedAt }))
      }
    })
  }
}
