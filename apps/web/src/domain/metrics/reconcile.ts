// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { MetricState } from '@/domain/metrics/catalog'
import type { DataProvenance } from '@/domain/shared/data-provenance'

/**
 * How much a line proves. `independent`: the two numbers come from different formulas, so a difference (or none) means something.
 * `same_source`: both sides run the same query or function, so agreement proves nothing and no difference is given.
 * `no_old_figure`: the Dashboard has no such number.
 */
export type ReconcileComparison = 'independent' | 'different_window' | 'same_source' | 'no_old_figure'

/** One line of the dual-run report: the number the Dashboard shows today, the registry's number, and how far apart they are. */
export interface ReconcileRow {
  metric_id: string
  version: number
  comparison: ReconcileComparison
  old_value: string | null
  new_value: string | null
  /** `old_value - new_value`, exact; only an `independent` or `different_window` line with both values has one (the second also measures the time position of the two reads). */
  difference: string | null
  /** The parts of the registry's value, so a difference can be attributed. */
  detail: Record<string, unknown> | null
  /** A caveat for the reader of the report; null when there is none. */
  note: string | null
  state: MetricState
  data_status: DataProvenance
  /** Only on the stored lines of the report: when the figure is as of, when it was read from the source, and its quality (provisional / approximate). */
  as_of?: string | null
  read_at?: string | null
  quality?: Record<string, unknown> | null
}

const parse = (text: string) => {
  const [whole, fraction = ''] = text.replace('-', '').split('.')
  return { digits: BigInt(`${whole}${fraction}`) * BigInt(text.startsWith('-') ? -1 : 1), scale: fraction.length }
}

/** `a - b` of two decimal strings (`-30000`, `62.0`), without a double in between. */
export function decimalDifference(a: string, b: string): string {
  const x = parse(a)
  const y = parse(b)
  const scale = Math.max(x.scale, y.scale)
  const ten = BigInt(10)
  const pow = (n: number) => Array.from({ length: n }).reduce<bigint>((p) => p * ten, BigInt(1))
  const diff = x.digits * pow(scale - x.scale) - y.digits * pow(scale - y.scale)
  const sign = diff < BigInt(0) ? '-' : ''
  const abs = (diff < BigInt(0) ? -diff : diff).toString().padStart(scale + 1, '0')
  return scale === 0 ? `${sign}${abs}` : `${sign}${abs.slice(0, -scale)}.${abs.slice(-scale)}`
}

export function reconcileRow(
  metric: { id: string; version: number },
  comparison: ReconcileComparison,
  oldValue: string | null,
  reading: { state: MetricState; value: string | null; data_status: DataProvenance; detail: Record<string, unknown> | null },
  note: string | null = null,
  stored?: { as_of: string | null; read_at: string | null; quality: Record<string, unknown> | null },
): ReconcileRow {
  const difference = (comparison === 'independent' || comparison === 'different_window') && oldValue !== null && reading.value !== null ? decimalDifference(oldValue, reading.value) : null
  return { metric_id: metric.id, version: metric.version, comparison, old_value: oldValue, new_value: reading.value, difference, detail: reading.detail, note, state: reading.state, data_status: reading.data_status, ...(stored ?? {}) }
}
