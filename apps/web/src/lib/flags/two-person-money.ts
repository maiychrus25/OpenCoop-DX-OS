// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ForbiddenError } from '@/domain/errors'

const on = (name: string): boolean => {
  const value = (process.env[name] ?? '').trim().toLowerCase()
  return value === '1' || value === 'true'
}

/**
 * Two people for real money (PO item 7): void a fresh leaf ticket, record a payout, add a ledger adjustment.
 * Read at call time; off by default, and with it off nothing about those three actions changes.
 */
export function isTwoPersonMoneyEnabled(): boolean {
  return on('DXOS_TWO_PERSON_MONEY')
}

/** The emergency rule exists only while the two-person rule is on and its own switch is on. */
export function isEmergencySelfApprovalEnabled(): boolean {
  return isTwoPersonMoneyEnabled() && on('DXOS_EMERGENCY_SELF_APPROVAL')
}

/** The largest amount (VND) a manager may self-approve in an emergency; null (refuse) unless set on purpose to a positive whole number. */
export function emergencySelfApprovalMaxVnd(): bigint | null {
  const raw = (process.env.DXOS_EMERGENCY_SELF_APPROVAL_MAX_VND ?? '').trim()
  if (!/^[0-9]{1,15}$/.test(raw)) return null
  const limit = BigInt(raw)
  return limit > BigInt(0) ? limit : null
}

/**
 * A demo installation: the web server runs with DXOS_DEMO_REALM=1, which only docker/docker-compose.demo.yml sets (exactly "1").
 * The demo exception needs this marker, the two-person rule and its own switch; any one missing and the exception does not exist.
 */
export function isDemoInstallation(): boolean {
  return process.env.DXOS_DEMO_REALM === '1'
}

/** The two exceptions never coexist: while the emergency switch is on the demo exception does not exist, so an emergency limit cannot be passed through it. */
export function isDemoSelfApprovalEnabled(): boolean {
  return isTwoPersonMoneyEnabled() && isDemoInstallation() && on('DXOS_DEMO_SELF_APPROVAL') && !on('DXOS_EMERGENCY_SELF_APPROVAL')
}

/** What the audit of a self-approval says about the switches: their effective state (a missing marker makes `demo_self_approval` false) and the non-secret limit. The operator who set them is not recorded. */
export function moneyExceptionSwitches(): Record<string, string | boolean | null> {
  const limit = emergencySelfApprovalMaxVnd()
  return {
    two_person_money: isTwoPersonMoneyEnabled(),
    emergency_self_approval: isEmergencySelfApprovalEnabled(),
    emergency_max_vnd: limit === null ? null : limit.toString(),
    demo_realm: isDemoInstallation(),
    demo_self_approval: isDemoSelfApprovalEnabled(),
  }
}

// A module-private brand: an object literal written anywhere else is a type error; only `actions/money-grant.ts` casts one.
declare const grantBrand: unique symbol

/** Proof that a money use case runs for an approved request: the requester is the recorded person. Only the proposal executor makes one. */
export interface SecondPersonGrant {
  readonly recordedBy: string
  readonly proposalId: string
  readonly [grantBrand]: true
}

/** With the rule on, a direct call (no grant from the proposal executor) cannot write money. With it off this is a no-op. */
export function requireSecondPerson(grant?: SecondPersonGrant): void {
  if (!isTwoPersonMoneyEnabled()) return
  if (!grant?.recordedBy || !grant.proposalId) {
    throw new ForbiddenError('Thao tác tiền cần hai người: một người đề nghị, một quản lý khác duyệt.', 'SECOND_PERSON_REQUIRED')
  }
}
