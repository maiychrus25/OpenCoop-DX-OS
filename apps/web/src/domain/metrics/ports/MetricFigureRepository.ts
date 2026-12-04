// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { StoredMetricObservation } from '@/domain/metrics/ports/MetricObservationRepository'

/** A stored row with everything a read door shows: the figure, its window and where it came from. */
export interface PublishedMetricObservation extends StoredMetricObservation {
  numerator: string | null
  denominator: string | null
  period_from: Date
  period_to: Date
  source_hash: string
  published_by: string
  supersedes_id: string | null
  created_at: Date
}

export interface MetricDefinitionRow {
  metric_id: string
  version: number
  window_kind: string
  aggregation: string
  formula_ref: string
  source: unknown
  change_note: string
  status: string
}

/** Read side of `core.metric_observations` for the read doors. One cooperative per call: every statement names it. */
export interface MetricFigureRepository {
  /**
   * The newest row nobody supersedes for the metric, version and scope. `scopeKey` null means the newest of any `period:<code>` scope.
   * `windowDays` limits it to rows whose window is exactly that many days (a daily slice); null puts no limit on the window.
   */
  latest(htxProfileId: string, metricId: string, version: number, scopeKey: string | null, windowDays: number | null): Promise<PublishedMetricObservation | null>
  /** The row `id` and the rows it replaced, newest first (`supersedes_id` followed back), at most `limit`. */
  chain(htxProfileId: string, id: string, limit: number): Promise<{ id: string; as_of: Date; source_hash: string; created_at: Date }[]>
  definition(metricId: string, version: number): Promise<MetricDefinitionRow | null>
}
