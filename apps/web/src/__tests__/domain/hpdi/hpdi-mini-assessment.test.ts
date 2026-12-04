// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import {
  HPDI_ASSESSMENT_METHODS,
  HPDI_MINI_RESPONDENT_ROLES,
  canonicalHpdiMiniInput,
  hpdiMiniDisagreement,
  hpdiMiniRoleCoverage,
  type HpdiMiniResponse,
} from '@/domain/hpdi/hpdi-mini-assessment'
import { isHpdiAssessmentEnabled, measuredDataProvenance } from '@/lib/flags/hpdi-assessment'

type Score = 0 | 10 | 20 | 30
const response = (userId: string, role: HpdiMiniResponse['role'], P: Score, D: Score, I: Score): HpdiMiniResponse => ({
  userId,
  role,
  answers: { P, D, I },
  answeredAt: '2026-12-04T00:00:00.000Z',
})

describe('HPDI-Mini assessment domain helpers', () => {
  test('canonical input is key-ordered and method-tagged', () => {
    expect(canonicalHpdiMiniInput({ I: 10, P: 20, D: 10 })).toBe('{"method":"hpdi-mini@1.0.0","P":20,"D":10,"I":10}')
  })

  test('disagreement is max-min per axis and null below two responses', () => {
    expect(hpdiMiniDisagreement([])).toBeNull()
    expect(hpdiMiniDisagreement([response('u1', 'manager', 10, 10, 10)])).toBeNull()
    expect(
      hpdiMiniDisagreement([response('u1', 'manager', 10, 30, 0), response('u2', 'officer', 30, 30, 10), response('u3', 'accountant', 20, 0, 10)])
    ).toEqual({ P: 20, D: 30, I: 10 })
  })

  test('role coverage counts distinct roles out of 3', () => {
    expect(hpdiMiniRoleCoverage([])).toEqual({ answeredRoles: [], expectedRoles: 3 })
    const two = [response('u1', 'manager', 10, 10, 10), response('u2', 'manager', 20, 10, 10), response('u3', 'accountant', 0, 0, 0)]
    expect(hpdiMiniRoleCoverage(two)).toEqual({ answeredRoles: ['manager', 'accountant'], expectedRoles: 3 })
  })

  test('respondent roles exclude the farmer and only the two approved methods are approved', () => {
    expect([...HPDI_MINI_RESPONDENT_ROLES]).toEqual(['manager', 'officer', 'accountant'])
    expect(HPDI_ASSESSMENT_METHODS).toEqual({
      'hpdi-formula@1.0.0': 'approved',
      'hpdi-mini@1.0.0': 'approved',
      'dti-axis-agri@0.1.0': 'draft',
      'dti-qd1567-sme@1.0': 'reference_only',
    })
  })
})

describe('HPDI assessment switch and provenance', () => {
  const saved = { flag: process.env.DXOS_HPDI_ASSESSMENT, dep: process.env.DXOS_DEPLOYMENT }
  afterEach(() => {
    for (const [name, value] of [['DXOS_HPDI_ASSESSMENT', saved.flag], ['DXOS_DEPLOYMENT', saved.dep]] as const) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  })

  test('the switch is off unless exactly 1 or true', () => {
    delete process.env.DXOS_HPDI_ASSESSMENT
    expect(isHpdiAssessmentEnabled()).toBe(false)
    for (const off of ['', '0', 'false', 'yes', 'on']) {
      process.env.DXOS_HPDI_ASSESSMENT = off
      expect(isHpdiAssessmentEnabled()).toBe(false)
    }
    for (const on of ['1', 'true', ' TRUE ']) {
      process.env.DXOS_HPDI_ASSESSMENT = on
      expect(isHpdiAssessmentEnabled()).toBe(true)
    }
  })

  test('provenance is real only on a production deployment', () => {
    delete process.env.DXOS_DEPLOYMENT
    expect(measuredDataProvenance()).toBe('synthetic')
    process.env.DXOS_DEPLOYMENT = 'staging'
    expect(measuredDataProvenance()).toBe('synthetic')
    process.env.DXOS_DEPLOYMENT = 'production'
    expect(measuredDataProvenance()).toBe('real')
  })
})
