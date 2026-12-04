// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { MetricState } from '@/domain/metrics/catalog'
import type { DataQualityBadge } from '@/domain/metrics/quality'

/** Who looks: the three human roles of the catalog, or the agent (which reads `ai.*` only and never sees a user id). */
export type MetricViewer = 'manager' | 'accountant' | 'officer' | 'agent'

export interface MetricLineage {
  formula_ref: string
  definition: { window_kind: string; aggregation: string; source: unknown; change_note: string; status: string }
  source_hash: string | null
  /** `manager:<id>` only for a manager viewer; for anyone else the kind alone (`manager`, `scheduler`). */
  published_by: string | null
  chain: { id: string; as_of: string; source_hash: string; created_at: string }[]
}

/** The contract of the metric read doors (WP17-03): one stored, published figure with its quality badge. Never computed live. */
export interface MetricFigureView {
  metric_id: string
  version: number
  unit: 'VND' | 'kg' | 'ratio' | 'hours' | 'USD'
  scope: string
  value: string | null
  numerator: string | null
  denominator: string | null
  state: MetricState
  published: boolean
  observation_id: string | null
  period_from: string | null
  period_to: string | null
  as_of: string | null
  read_at: string | null
  badge: DataQualityBadge
  lineage?: MetricLineage
}
