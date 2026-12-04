// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { MetricState } from '@/domain/metrics/catalog'
import type { DataProvenance } from '@/domain/shared/data-provenance'

/** One row to append to `core.metric_observations`. A value exists exactly when `state` is `ok` (the table checks it too). */
export interface NewMetricObservation {
  htx_profile_id: string
  metric_id: string
  version: number
  scope_key: string
  period_from: Date
  period_to: Date
  as_of: Date
  published_by: string
  value: string | null
  numerator: string | null
  denominator: string | null
  state: MetricState
  data_status: DataProvenance
  detail: Record<string, unknown> | null
  quality: Record<string, unknown>
  source_ref: Record<string, unknown>
  source_hash: string
}

export interface StoredMetricObservation {
  metric_id: string
  version: number
  scope_key: string
  as_of: Date
  state: MetricState
  /** The decimal text the database holds; null unless the state is `ok`. */
  value: string | null
  data_status: DataProvenance
  detail: Record<string, unknown> | null
}

/** Append-only store of published metric figures; one HTX per call, and there is no update and no delete. */
export interface MetricObservationRepository {
  /** Appends the row unless one with the same key exists; true when it was added. Never changes an existing row. */
  appendIfAbsent(row: NewMetricObservation): Promise<boolean>
  /**
   * The newest stored row of each metric id and version for one settlement period: the period-scoped ones (`period:<code>`) and the
   * HTX-scoped ones of exactly the window [from, to).
   */
  forPeriod(htxProfileId: string, code: string, from: Date, to: Date): Promise<StoredMetricObservation[]>
}
