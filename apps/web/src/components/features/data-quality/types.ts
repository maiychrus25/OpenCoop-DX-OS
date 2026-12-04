// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// The read door's figure as this screen uses it. It is not imported from domain/metrics: the isolation test lets only the page
// import the registry. The page passes the real MetricFigureView, and tsc checks that it fits this shape.

export type QualityStatus = 'ok' | 'zero' | 'missing' | 'error' | 'not_applicable' | 'stale'
export type QualityLevel = 'good' | 'warn' | 'bad' | 'neutral'

export interface FigureBadge {
  quality_status: QualityStatus
  level: QualityLevel
  data_status: 'real' | 'synthetic' | 'insufficient_evidence'
  source: string
  owner: string
  version_label: string
  coverage: { rows: number | null; denominator: string | null }
  provisional: boolean
  reason: string | null
  open_issues: { id: string; rule_id: string; severity: string }[]
}

export interface FigureLineage {
  formula_ref: string
  definition: { window_kind: string; aggregation: string; source: unknown; change_note: string; status: string }
  source_hash: string | null
  published_by: string | null
  chain: { id: string; as_of: string; source_hash: string; created_at: string }[]
}

export interface FigureView {
  metric_id: string
  version: number
  unit: 'VND' | 'kg' | 'ratio' | 'hours' | 'USD'
  scope: string
  value: string | null
  state: 'ok' | 'missing' | 'error' | 'na'
  published: boolean
  as_of: string | null
  badge: FigureBadge
  lineage?: FigureLineage
}
