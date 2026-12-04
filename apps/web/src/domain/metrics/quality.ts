// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { MetricCatalogEntry } from '@/domain/metrics/catalog'
import type { StoredMetricObservation } from '@/domain/metrics/ports/MetricObservationRepository'
import type { OpenIssue } from '@/domain/data-quality/ports/DataQualityIssueRepository'
import type { DataProvenance } from '@/domain/shared/data-provenance'
import { DQ_SOURCE_ERROR } from '@/domain/data-quality/rules'

/** A daily figure is stale this long after its `as_of` (a day plus two hours for a late run); a period figure never is. */
export const STALE_AFTER_HOURS = 26

export interface DataQualityBadge {
  quality_status: 'ok' | 'zero' | 'missing' | 'error' | 'not_applicable' | 'stale'
  level: 'good' | 'warn' | 'bad' | 'neutral'
  data_status: DataProvenance
  source: string
  owner: string
  version_label: string
  coverage: { rows: number | null; denominator: string | null }
  provisional: boolean
  reason: string | null
  open_issues: { id: string; rule_id: string; severity: string }[]
}

/**
 * The `source_record_id` of a data quality item about one stored figure: it names the figure exactly as its observation key does
 * (metric, version, scope and the row's window), so an incident on another day is another item and the read door finds the items of
 * one figure only. A figure with no window of its own (an instant, or a period closing) has `from = to`, the instant its row is keyed by.
 */
export const metricRecordId = (metricId: string, version: number, scopeKey: string, windowFrom: Date, windowTo: Date): string =>
  `${metricId}@${version}|${scopeKey}|${windowFrom.toISOString()}/${windowTo.toISOString()}`

export interface ParsedMetricRecordId {
  metricId: string
  version: number
  scopeKey: string
  windowFrom: Date
  windowTo: Date
}

/**
 * The inverse of `metricRecordId`, and the only place that reads that format back. The window is the last `|` segment (`<from>/<to>`, ISO
 * dates hold neither character); the metric id and the version end at the first `|` (a metric id has no `|` or `@`); the scope is what lies
 * between, whatever it holds. Null for anything that is not such an id.
 */
export function parseMetricRecordId(recordId: string): ParsedMetricRecordId | null {
  const lastBar = recordId.lastIndexOf('|')
  const firstBar = recordId.indexOf('|')
  if (firstBar < 0 || lastBar <= firstBar) return null
  const head = recordId.slice(0, firstBar)
  const at = head.lastIndexOf('@')
  const [from, to, ...extra] = recordId.slice(lastBar + 1).split('/')
  const version = Number(head.slice(at + 1))
  const windowFrom = new Date(from ?? '')
  const windowTo = new Date(to ?? '')
  if (at < 1 || extra.length > 0 || !Number.isInteger(version) || Number.isNaN(windowFrom.getTime()) || Number.isNaN(windowTo.getTime())) return null
  return { metricId: head.slice(0, at), version, scopeKey: recordId.slice(firstBar + 1, lastBar), windowFrom, windowTo }
}

/** The start of every record id of one metric version and scope (`scopeKey` null: of any `period:` scope), for a lookup by prefix. */
export const metricRecordPrefix = (metricId: string, version: number, scopeKey: string | null): string =>
  scopeKey === null ? `${metricId}@${version}|period:` : `${metricId}@${version}|${scopeKey}|`

const isZero = (value: string | null) => value !== null && /^-?0+(\.0+)?$/.test(value)
const text = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null)

/** Pure: says how far a stored figure can be trusted. A missing figure is never 0, and nothing but a clean real figure is good. */
export function classifyFigure(row: StoredMetricObservation | null, def: MetricCatalogEntry, openIssues: OpenIssue[], now: Date): DataQualityBadge {
  const base = {
    source: def.source,
    owner: def.owner,
    version_label: `${def.id}@${def.version}`,
    open_issues: openIssues.map(({ id, rule_id, severity }) => ({ id, rule_id, severity })),
  }
  const p0 = openIssues.some((i) => i.severity === 'P0_BLOCKER')
  if (!row) {
    return { ...base, quality_status: 'missing', level: p0 ? 'bad' : 'warn', data_status: 'insufficient_evidence', coverage: { rows: null, denominator: null }, provisional: false, reason: 'NO_PUBLISHED_SNAPSHOT' }
  }
  const q = row.quality ?? {}
  const provisional = q.provisional === true
  const common = {
    ...base,
    data_status: row.data_status,
    coverage: { rows: typeof q.rows === 'number' ? q.rows : null, denominator: text(row.denominator) ?? text(q.denominator) },
    provisional,
    reason: text(q.reason) ?? text(q.error),
  }
  if (row.state === 'na') return { ...common, quality_status: 'not_applicable', level: 'neutral' }
  if (row.state === 'error' || openIssues.some((i) => i.rule_id === DQ_SOURCE_ERROR)) return { ...common, quality_status: 'error', level: 'bad' }
  if (row.state === 'missing') return { ...common, quality_status: 'missing', level: p0 ? 'bad' : 'warn' }
  const stale = def.window !== 'period' && now.getTime() - row.as_of.getTime() > STALE_AFTER_HOURS * 3600_000
  const clean = !stale && !provisional && row.data_status === 'real' && openIssues.length === 0
  return { ...common, quality_status: stale ? 'stale' : isZero(row.value) ? 'zero' : 'ok', level: p0 ? 'bad' : clean ? 'good' : 'warn' }
}
