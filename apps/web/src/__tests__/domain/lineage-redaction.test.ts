// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { redactLineage } from '@/domain/metrics/lineage-redaction'
import type { MetricLineage } from '@/domain/metrics/figure'

const lineage = (over: Partial<MetricLineage['definition']> = {}, published_by: string | null = 'manager:u-1'): MetricLineage => ({
  formula_ref: 'f@1',
  definition: { window_kind: 'window', aggregation: 'sum', change_note: 'n', status: 'active', source: { table: 'app_tea.member_settlements', columns: ['net_kg', 'amount_vnd', 'payable_vnd', 'bank_account', 'status'], filter: 'status = VALID', nested: { amount: 'x', payable_vnd: 1, keep: 'y', deeper: [{ bank_account: 'b', ok: 1 }] } }, ...over },
  source_hash: 'h', published_by, chain: [],
})

describe('redactLineage', () => {
  it('officer never sees money columns', () => {
    const out = redactLineage(lineage(), 'officer')
    expect(out.definition.source).toEqual({ table: 'app_tea.member_settlements', columns: ['net_kg', { redacted: true }, { redacted: true }, { redacted: true }, 'status'], filter: 'status = VALID', nested: { keep: 'y', deeper: [{ ok: 1 }] } })
    expect(JSON.stringify(out)).not.toMatch(/amount_vnd|payable_vnd|bank_account/)
  })

  it('agent and accountant never see a user id', () => {
    for (const viewer of ['agent', 'accountant', 'officer'] as const) expect(redactLineage(lineage(), viewer).published_by).toBe('manager')
    expect(redactLineage(lineage({}, 'scheduler'), 'agent').published_by).toBe('scheduler')
    expect(redactLineage(lineage(), 'manager').published_by).toBe('manager:u-1')
    expect(redactLineage(lineage({}, null), 'agent').published_by).toBeNull()
  })

  it('leaves the source whole for the others and does not change its argument', () => {
    const input = lineage()
    const copy = JSON.stringify(input)
    expect(redactLineage(input, 'accountant').definition.source).toEqual(input.definition.source)
    redactLineage(input, 'officer')
    expect(JSON.stringify(input)).toBe(copy)
  })
})
