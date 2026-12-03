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
