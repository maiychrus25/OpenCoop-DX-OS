// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ForbiddenError, NotFoundError, ValidationError } from '@/domain/errors'
import { findMetric, METRIC_CATALOG, type MetricCatalogEntry } from '@/domain/metrics/catalog'
import type { MetricFigureView, MetricLineage, MetricViewer } from '@/domain/metrics/figure'
import { redactLineage } from '@/domain/metrics/lineage-redaction'
import type { MetricFigureRepository, PublishedMetricObservation } from '@/domain/metrics/ports/MetricFigureRepository'
import { classifyFigure, metricRecordId, metricRecordPrefix, parseMetricRecordId } from '@/domain/metrics/quality'
import type { DataQualityIssueRepository, OpenIssue } from '@/domain/data-quality/ports/DataQualityIssueRepository'
import { DQ_SOURCE_ERROR } from '@/domain/data-quality/rules'
import { isTeaOrUnknown } from '@/domain/packs/tea-scope'
import type { MetricCaller } from './MetricReader'

const SOURCE_TABLE = 'core.metric_observations'
const CHAIN_LIMIT = 20
/** A scope a door accepts: the cooperative's own figures, or one settlement period by its code. Nothing like `household:<id>`. */
const SCOPE = /^(htx|period:[A-Za-z0-9._-]{1,64})$/

/**
 * The one use case behind both read doors (WP17-03). It returns the newest published, not superseded row of a figure with its quality
 * badge; it never computes a figure live and never writes. With no row the answer is `missing` (never 0), a tea figure of a cooperative
 * known not to have `tea-core` is `na`, and a settlement period nobody published is not found. Every statement names the caller's
 * cooperative, so another cooperative's figure or issue is never seen: it is simply absent (a period) or `missing` (the cooperative's own scope).
 */
export class ReadMetricFigureUseCase {
  constructor(
    private readonly figures: MetricFigureRepository,
    private readonly issues: DataQualityIssueRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The latest figure of every active metric the caller's role may read: the cooperative's own scope, and the newest period for a settlement metric. */
  async list(caller: MetricCaller): Promise<MetricFigureView[]> {
    const entries = METRIC_CATALOG.filter((m) => m.status === 'active' && m.roles.includes(caller.role))
    const views: MetricFigureView[] = []
    for (const entry of entries) views.push(await this.figure(caller, entry, entry.window === 'period' ? null : 'htx', caller.role, false))
    return views
  }

  async one(caller: MetricCaller, q: { metric_id: string; version: number; scope: string }, viewer: MetricViewer): Promise<MetricFigureView> {
    const entry = findMetric(q.metric_id, q.version)
    if (!entry) throw new NotFoundError('Chỉ số không tồn tại.')
    // Deny by default and before any read: the agent reads `ai.*` only, and a role the catalog does not list reads nothing.
    if (viewer === 'agent' && !entry.id.startsWith('ai.')) throw new ForbiddenError('Agent chỉ được xem chỉ số ai.*.', 'METRIC_FORBIDDEN')
    if (!entry.roles.includes(caller.role)) throw new ForbiddenError('Vai trò này không được xem chỉ số này.', 'METRIC_FORBIDDEN')
    if (entry.status !== 'active') throw new ValidationError('Công thức cũ chỉ để so sánh, chưa đọc được.', 'METRIC_NOT_READABLE')
    if (!SCOPE.test(q.scope) || (entry.window === 'period') !== q.scope.startsWith('period:')) {
      throw new ValidationError('Phạm vi không hợp lệ cho chỉ số này.', 'METRIC_SCOPE_UNSUPPORTED')
    }
    return this.figure(caller, entry, q.scope, viewer, true)
  }

  private async figure(caller: MetricCaller, entry: MetricCatalogEntry, scope: string | null, viewer: MetricViewer, withLineage: boolean): Promise<MetricFigureView> {
    const now = this.now()
    const head = { metric_id: entry.id, version: entry.version, unit: entry.unit as MetricFigureView['unit'] }
    if (entry.pack === 'tea-core' && !isTeaOrUnknown(caller.packs)) {
      const badge = { ...classifyFigure(null, entry, [], now), quality_status: 'not_applicable' as const, level: 'neutral' as const, reason: 'PACK_NOT_ENABLED' }
      return { ...head, scope: scope ?? 'period', value: null, numerator: null, denominator: null, state: 'na', published: false, observation_id: null, period_from: null, period_to: null, as_of: null, read_at: null, badge }
    }
    const row = await this.figures.latest(caller.htxProfileId, entry.id, entry.version, scope, entry.window === 'window' ? 1 : null)
    const open = await this.openIssues(caller.htxProfileId, entry, scope, row)
    // A period with no row and no open failure of the caller's own cooperative is not found (another cooperative's period gives the same
    // answer: the lookup is tenant-scoped). One whose write failed is `missing` and bad, since its item is the only trace. An htx scope is `missing`.
    if (!row && open.length === 0 && scope !== null && scope.startsWith('period:')) throw new NotFoundError('Kỳ quyết toán chưa có số đã công bố.')
    const badge = classifyFigure(row, entry, open, now)
    if (!row) {
      return { ...head, scope: scope ?? 'period', value: null, numerator: null, denominator: null, state: 'missing', published: false, observation_id: null, period_from: null, period_to: null, as_of: null, read_at: null, badge }
    }
    const view: MetricFigureView = {
      ...head, scope: row.scope_key, value: row.value, numerator: row.numerator, denominator: row.denominator, state: row.state, published: true, observation_id: row.id,
      period_from: row.period_from.toISOString(), period_to: row.period_to.toISOString(), as_of: row.as_of.toISOString(), read_at: row.read_at, badge,
    }
    if (withLineage) {
      const lineage = await this.lineage(caller.htxProfileId, row, viewer)
      if (lineage) view.lineage = lineage
    }
    return view
  }

  /**
   * The open items that count for the figure: those about its exact window, and an open source error (DQ-VAL-06) of a window newer than the
   * stored row, or any such error when there is no row. A failed read stores no row, so its item is the only trace of it.
   */
  private async openIssues(htxProfileId: string, entry: MetricCatalogEntry, scope: string | null, row: PublishedMetricObservation | null): Promise<OpenIssue[]> {
    const exact = row ? await this.issues.openFor(htxProfileId, SOURCE_TABLE, [metricRecordId(row.metric_id, row.version, row.scope_key, row.period_from, row.period_to)]) : []
    const failures = (await this.issues.openWithPrefix(htxProfileId, SOURCE_TABLE, metricRecordPrefix(entry.id, entry.version, scope))).filter((i) => {
      if (i.rule_id !== DQ_SOURCE_ERROR) return false
      const parsed = parseMetricRecordId(i.source_record_id)
      return parsed !== null && (row === null || parsed.windowTo.getTime() > row.period_to.getTime())
    })
    const seen = new Set(exact.map((i) => i.id))
    return [...exact, ...failures.filter((i) => !seen.has(i.id)).map(({ id, rule_id, severity }) => ({ id, rule_id, severity }))]
  }

  private async lineage(htxProfileId: string, row: PublishedMetricObservation, viewer: MetricViewer): Promise<MetricLineage | null> {
    const definition = await this.figures.definition(row.metric_id, row.version)
    if (!definition) return null
    const chain = await this.figures.chain(htxProfileId, row.id, CHAIN_LIMIT)
    return redactLineage({
      formula_ref: definition.formula_ref,
      definition: { window_kind: definition.window_kind, aggregation: definition.aggregation, source: definition.source, change_note: definition.change_note, status: definition.status },
      source_hash: row.source_hash,
      published_by: row.published_by,
      chain: chain.map((c) => ({ id: c.id, as_of: c.as_of.toISOString(), source_hash: c.source_hash, created_at: c.created_at.toISOString() })),
    }, viewer)
  }
}
