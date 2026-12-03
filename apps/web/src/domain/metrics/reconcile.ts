// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { MetricState } from '@/domain/metrics/catalog'
import type { DataProvenance } from '@/domain/shared/data-provenance'

/** One line of the dual-run report: the number the Dashboard shows today, the registry's number, and how far apart they are. */
export interface ReconcileRow {
  metric_id: string
  version: number
  old_value: string | null
  new_value: string | null
  /** `old_value - new_value`, exact; null unless both exist. */
  difference: string | null
  state: MetricState
  data_status: DataProvenance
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

export function reconcileRow(metric: { id: string; version: number }, oldValue: string | null, reading: { state: MetricState; value: string | null; data_status: DataProvenance }): ReconcileRow {
  const difference = oldValue !== null && reading.value !== null ? decimalDifference(oldValue, reading.value) : null
  return { metric_id: metric.id, version: metric.version, old_value: oldValue, new_value: reading.value, difference, state: reading.state, data_status: reading.data_status }
}
