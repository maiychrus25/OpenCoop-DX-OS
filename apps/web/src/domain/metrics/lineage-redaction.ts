// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { MetricLineage, MetricViewer } from '@/domain/metrics/figure'

/** Source columns an officer may not see (the officer has no money and no bank account: WP17-01 section 4.3). */
const MONEY_COLUMN = /(_vnd|^amount|^payable|bank)/

const redactSource = (value: unknown): unknown => {
  if (typeof value === 'string') return MONEY_COLUMN.test(value) ? { redacted: true } : value
  if (Array.isArray(value)) return value.map(redactSource)
  // A money column named as a key is dropped, at any depth: the key itself says what the value is.
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([k]) => !MONEY_COLUMN.test(k)).map(([k, v]) => [k, redactSource(v)]))
  return value
}

/**
 * What a viewer may see of a figure's lineage: an officer gets `{ redacted: true }` in place of every money column named in a value of the source
 * description, and a key that names one is dropped, and nobody but a manager gets a user id (`published_by` is cut to its kind). Pure: it returns a new object.
 */
export function redactLineage(lineage: MetricLineage, viewer: MetricViewer): MetricLineage {
  return {
    ...lineage,
    definition: viewer === 'officer' ? { ...lineage.definition, source: redactSource(lineage.definition.source) } : lineage.definition,
    published_by: viewer === 'manager' || lineage.published_by === null ? lineage.published_by : lineage.published_by.split(':')[0],
  }
}
