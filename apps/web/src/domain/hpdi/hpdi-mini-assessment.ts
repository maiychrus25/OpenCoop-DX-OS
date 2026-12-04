// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { HPDI_MINI_VERSION, type HpdiMiniScoreOption } from '@/domain/hpdi/hpdi-mini'

/** The staff who answer the three Mini questions. No farmer: members are not staff (Tech Lead ruling, Q6). */
export type HpdiMiniRole = 'manager' | 'officer' | 'accountant'
export const HPDI_MINI_RESPONDENT_ROLES: readonly HpdiMiniRole[] = ['manager', 'officer', 'accountant']

export interface HpdiMiniAnswers {
  P: HpdiMiniScoreOption
  D: HpdiMiniScoreOption
  I: HpdiMiniScoreOption
}

export interface HpdiMiniResponse {
  userId: string
  role: HpdiMiniRole
  answers: HpdiMiniAnswers
  answeredAt: string
}

/** The text the input hash is taken over: fixed key order, method-tagged, so the same answers always hash the same. */
export function canonicalHpdiMiniInput(a: HpdiMiniAnswers): string {
  return JSON.stringify({ method: HPDI_MINI_VERSION, P: a.P, D: a.D, I: a.I })
}

/** Spread of the answers per axis (max - min); 360 never averages. Null below two responses. */
export function hpdiMiniDisagreement(responses: readonly HpdiMiniResponse[]): { P: number; D: number; I: number } | null {
  if (responses.length < 2) return null
  const spread = (axis: 'P' | 'D' | 'I') => {
    const values = responses.map((r) => r.answers[axis])
    return Math.max(...values) - Math.min(...values)
  }
  return { P: spread('P'), D: spread('D'), I: spread('I') }
}

export function hpdiMiniRoleCoverage(responses: readonly HpdiMiniResponse[]): { answeredRoles: HpdiMiniRole[]; expectedRoles: 3 } {
  const answered = new Set(responses.map((r) => r.role))
  return { answeredRoles: HPDI_MINI_RESPONDENT_ROLES.filter((role) => answered.has(role)), expectedRoles: 3 }
}

/** Only Mini and its formula are approved (PO 2026-12-03, decision 3); the DTI axis catalogue stays a draft and QD 1567 a reference. */
export const HPDI_ASSESSMENT_METHODS = {
  'hpdi-formula@1.0.0': 'approved',
  'hpdi-mini@1.0.0': 'approved',
  'dti-axis-agri@0.1.0': 'draft',
  'dti-qd1567-sme@1.0': 'reference_only',
} as const
