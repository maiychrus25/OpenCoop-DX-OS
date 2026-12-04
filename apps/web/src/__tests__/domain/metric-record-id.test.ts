// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { metricRecordId, metricRecordPrefix, parseMetricRecordId } from '@/domain/metrics/quality'

const FROM = new Date('2026-11-27T17:00:00Z')
const TO = new Date('2026-11-28T17:00:00Z')

describe('metricRecordId and parseMetricRecordId', () => {
  it.each([
    ['leaf.net_kg', 1, 'htx'],
    ['settlement.period_total_vnd', 2, 'period:QT-1.a_b'],
    ['ai.proposal_approval_rate', 1, 'agent:a/label:l'],
    ['leaf.net_kg', 1, 'ht_%x'],
    ['leaf.net_kg', 1, 'a|b'],
  ])('round-trips %s@%s in scope %s', (metricId, version, scopeKey) => {
    const id = metricRecordId(metricId, version, scopeKey, FROM, TO)
    expect(parseMetricRecordId(id)).toEqual({ metricId, version, scopeKey, windowFrom: FROM, windowTo: TO })
    expect(id.startsWith(metricRecordPrefix(metricId, version, scopeKey))).toBe(true)
  })

  it('has a prefix per scope that another scope does not share, and one for every period scope', () => {
    const id = metricRecordId('leaf.net_kg', 1, 'htx2', FROM, TO)
    expect(id.startsWith(metricRecordPrefix('leaf.net_kg', 1, 'htx'))).toBe(false)
    expect(metricRecordId('settlement.period_total_vnd', 1, 'period:P1', TO, TO).startsWith(metricRecordPrefix('settlement.period_total_vnd', 1, null))).toBe(true)
    expect(metricRecordId('leaf.net_kg', 1, 'htx', FROM, TO).startsWith(metricRecordPrefix('leaf.net_kg', 1, null))).toBe(false)
  })

  it.each(['', 'leaf.net_kg', 'leaf.net_kg@1|htx', 'leaf.net_kg@1|htx|garbage', 'leaf.net_kg@x|htx|2026-11-27T17:00:00.000Z/2026-11-28T17:00:00.000Z', '@1|htx|2026-11-27T17:00:00.000Z/2026-11-28T17:00:00.000Z', 'leaf.net_kg@1|htx|a/b/c'])('returns null for %p', (id) => {
    expect(parseMetricRecordId(id)).toBeNull()
  })
})
