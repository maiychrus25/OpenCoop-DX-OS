// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { classifyFigure } from '@/domain/metrics/quality'
import { METRIC_CATALOG } from '@/domain/metrics/catalog'
import type { StoredMetricObservation } from '@/domain/metrics/ports/MetricObservationRepository'

const def = (id: string) => METRIC_CATALOG.find((m) => m.id === id)!
const DAILY = def('leaf.net_kg')
const PERIOD = def('settlement.period_total_vnd')
const AS_OF = new Date('2026-11-28T17:00:00Z')
const HOUR = 3600_000
const row = (over: Partial<StoredMetricObservation> = {}): StoredMetricObservation => ({
  id: 'o1', metric_id: 'leaf.net_kg', version: 1, scope_key: 'htx', as_of: AS_OF, state: 'ok', value: '12.5', data_status: 'real',
  detail: null, quality: { rows: 4 }, read_at: null, ...over,
})
const issue = (rule_id: string, severity = 'P0_BLOCKER') => ({ id: 'i1', rule_id, severity })
const soon = new Date(AS_OF.getTime() + HOUR)

describe('classifyFigure', () => {
  test('zero is ok and good, missing is null and warn, never 0', () => {
    const zero = classifyFigure(row({ value: '0.0' }), DAILY, [], soon)
    expect(zero).toMatchObject({ quality_status: 'zero', level: 'good' })
    const none = classifyFigure(null, DAILY, [], soon)
    expect(none).toMatchObject({ quality_status: 'missing', level: 'warn', reason: 'NO_PUBLISHED_SNAPSHOT', data_status: 'insufficient_evidence' })
    expect(classifyFigure(row({ state: 'missing', value: null }), DAILY, [], soon)).toMatchObject({ quality_status: 'missing', level: 'warn' })
    expect(classifyFigure(row(), DAILY, [], soon)).toMatchObject({ quality_status: 'ok', level: 'good', version_label: 'leaf.net_kg@1' })
  })

  test('na is not_applicable and neutral', () => {
    expect(classifyFigure(row({ state: 'na', value: null, quality: { reason: 'D_ext missing' } }), DAILY, [], soon))
      .toMatchObject({ quality_status: 'not_applicable', level: 'neutral', reason: 'D_ext missing' })
  })

  test('a daily figure older than 26 h after its as_of is stale, a period figure never', () => {
    const at = (h: number) => new Date(AS_OF.getTime() + h * HOUR)
    expect(classifyFigure(row(), DAILY, [], at(26)).quality_status).toBe('ok')
    expect(classifyFigure(row(), DAILY, [], at(26.01))).toMatchObject({ quality_status: 'stale', level: 'warn' })
    expect(classifyFigure(row(), PERIOD, [], at(24 * 40)).quality_status).toBe('ok')
  })

  test('an open DQ-VAL-06 issue makes the status error and the level bad', () => {
    expect(classifyFigure(row(), DAILY, [issue('DQ-VAL-06')], soon)).toMatchObject({ quality_status: 'error', level: 'bad' })
    expect(classifyFigure(row({ state: 'error', value: null }), DAILY, [], soon)).toMatchObject({ quality_status: 'error', level: 'bad' })
  })

  test('an open P0 makes level bad even when the value is ok', () => {
    const badge = classifyFigure(row(), DAILY, [issue('DQ-VAL-07')], soon)
    expect(badge).toMatchObject({ quality_status: 'ok', level: 'bad', open_issues: [{ id: 'i1', rule_id: 'DQ-VAL-07', severity: 'P0_BLOCKER' }] })
    expect(classifyFigure(row(), DAILY, [issue('DQ-FRESH-06', 'P1_WARN')], soon).level).toBe('warn')
  })

  test('provisional or synthetic is never good', () => {
    expect(classifyFigure(row({ quality: { provisional: true } }), PERIOD, [], soon)).toMatchObject({ level: 'warn', provisional: true })
    expect(classifyFigure(row({ data_status: 'synthetic' }), DAILY, [], soon).level).toBe('warn')
  })

  test('insufficient_evidence with ok is warn', () => {
    expect(classifyFigure(row({ data_status: 'insufficient_evidence' }), DAILY, [], soon)).toMatchObject({ quality_status: 'ok', level: 'warn', data_status: 'insufficient_evidence' })
  })
})
