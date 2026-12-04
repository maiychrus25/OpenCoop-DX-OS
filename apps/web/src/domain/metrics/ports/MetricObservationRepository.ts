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
  /** The row this one replaces, when the source changed after the first row was stored; null for a first row. */
  supersedes_id: string | null
}

export interface StoredMetricObservation {
  id: string
  metric_id: string
  version: number
  scope_key: string
  as_of: Date
  state: MetricState
  /** The decimal text the database holds, with the scale it was stored at; null unless the state is `ok`. */
  value: string | null
  /** Present when the reader selects it (the read doors do; `forPeriod` does not). */
  denominator?: string | null
  data_status: DataProvenance
  detail: Record<string, unknown> | null
  quality: Record<string, unknown> | null
  /** When the figure was read from the source (`source_ref.read_at`), as an ISO string. */
  read_at: string | null
}

/** The lock of a figure was not granted in time (another writer holds it): nothing was written, the next run repairs it. */
export class MetricFigureBusyError extends Error {
  constructor() {
    super('Metric figure busy: lock wait timed out')
    this.name = 'MetricFigureBusyError'
  }
}

export type SupersedeResult = { kind: 'inserted' } | { kind: 'existing' } | { kind: 'superseded'; previous_id: string } | { kind: 'changed'; stored_hash: string }

export type AppendResult = { added: true; id: string } | { added: false; stored_hash: string }

/** Append-only store of published metric figures; one HTX per call, and there is no update and no delete. */
export interface MetricObservationRepository {
  /** Appends the row unless one with the same unique key exists, which is then left as it is and its `source_hash` returned. */
  append(row: NewMetricObservation): Promise<AppendResult>
  /**
   * For a figure that may change after its first row (a settlement figure): in one atomic step, looks at the newest row nobody supersedes.
   * None: the row is the first and is inserted. Same `source_hash`: nothing is written. Another hash: a row with `as_of = supersedeAsOf`
   * that names the newest one is inserted. Two writers at once cannot fork the chain. `changed` is a key that already holds other
   * figures (the same instant): nothing is written.
   */
  appendSuperseding(row: NewMetricObservation, supersedeAsOf: Date): Promise<SupersedeResult>
  /**
   * The newest stored row, not superseded, of each metric id and version for one settlement period: the period-scoped ones
   * (`period:<code>`), the HTX-scoped ones of exactly the window [from, to), and the approval rate read as of `to`.
   */
  forPeriod(htxProfileId: string, code: string, from: Date, to: Date): Promise<StoredMetricObservation[]>
}
