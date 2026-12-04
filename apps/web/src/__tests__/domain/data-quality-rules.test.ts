// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { DQ_RULES, dqRule } from '@/domain/data-quality/rules'

describe('DQ_RULES', () => {
  test('every rule has dimension, severity, owner', () => {
    expect(DQ_RULES.length).toBeGreaterThan(0)
    for (const rule of DQ_RULES) {
      expect(rule.id).toMatch(/^DQ-(COMP|FRESH|VAL)-[0-9]{2}$/)
      expect(['completeness', 'freshness', 'validity']).toContain(rule.dimension)
      expect(['P0_BLOCKER', 'P1_WARN', 'P2_INFO']).toContain(rule.severity)
      expect(['manager', 'accountant', 'officer']).toContain(rule.owner_role)
    }
  })

  test('dqRule returns a known rule and throws on an unknown id', () => {
    expect(dqRule('DQ-VAL-06')).toMatchObject({ severity: 'P0_BLOCKER', owner_role: 'manager' })
    expect(() => dqRule('DQ-VAL-99')).toThrow(/Unknown data quality rule/)
  })
})
