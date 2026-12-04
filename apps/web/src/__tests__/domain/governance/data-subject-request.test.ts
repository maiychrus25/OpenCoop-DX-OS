/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ConflictError, ValidationError } from '@/domain/errors'
import { matchesLegalHold } from '@/domain/governance/legal-hold'
import {
  DSR_STATUSES,
  OPEN_DSR_STATUSES,
  holdScopeFor,
  planDecision,
  planVerification,
} from '@/domain/governance/data-subject-request'

describe('the open statuses', () => {
  it('are received, verified and on_hold', () => {
    expect([...OPEN_DSR_STATUSES].sort()).toEqual(['on_hold', 'received', 'verified'])
    expect(DSR_STATUSES).toHaveLength(5)
  })
})

describe('planVerification', () => {
  it('moves a received request to verified when an identity check is given', () => {
    expect(planVerification({ from: 'received', identityCheck: 'known_in_person' })).toEqual({ to: 'verified' })
  })
  it.each(['verified', 'on_hold', 'fulfilled', 'refused'] as const)('refuses from %s with a conflict', (from) => {
    expect(() => planVerification({ from, identityCheck: 'account_login' })).toThrow(ConflictError)
  })
  it('needs a known identity check', () => {
    expect(() => planVerification({ from: 'received', identityCheck: undefined })).toThrow(ValidationError)
    expect(() => planVerification({ from: 'received', identityCheck: 'guessed' })).toThrow(ValidationError)
  })
})

describe('planDecision', () => {
  it.each(['access', 'export', 'rectify'] as const)('fulfils a %s request from verified or on_hold without reading a hold', (kind) => {
    for (const from of ['verified', 'on_hold'] as const) {
      expect(planDecision({ from, kind, outcome: 'fulfilled' })).toEqual({ to: 'fulfilled', refusalReason: null, readHold: false })
    }
  })
  it('reads the hold first when a delete request is fulfilled', () => {
    for (const from of ['verified', 'on_hold'] as const) {
      expect(planDecision({ from, kind: 'delete', outcome: 'fulfilled' })).toEqual({ to: 'fulfilled', refusalReason: null, readHold: true })
    }
  })
  it('never fulfils a request that is still only received', () => {
    expect(() => planDecision({ from: 'received', kind: 'access', outcome: 'fulfilled' })).toThrow(ConflictError)
  })
  it.each(['fulfilled', 'refused'] as const)('treats %s as final', (from) => {
    expect(() => planDecision({ from, kind: 'access', outcome: 'refused', refusalReason: 'duplicate_request' })).toThrow(ConflictError)
    expect(() => planDecision({ from, kind: 'access', outcome: 'fulfilled' })).toThrow(ConflictError)
  })
  it('a refusal needs a reason from the list and reads no hold', () => {
    expect(planDecision({ from: 'verified', kind: 'delete', outcome: 'refused', refusalReason: 'legal_obligation_to_keep' })).toEqual({
      to: 'refused', refusalReason: 'legal_obligation_to_keep', readHold: false,
    })
    expect(() => planDecision({ from: 'verified', kind: 'delete', outcome: 'refused' })).toThrow(ValidationError)
    expect(() => planDecision({ from: 'verified', kind: 'delete', outcome: 'refused', refusalReason: 'because' })).toThrow(ValidationError)
  })
  it('from received only identity_not_verified may refuse', () => {
    expect(planDecision({ from: 'received', kind: 'access', outcome: 'refused', refusalReason: 'identity_not_verified' }).to).toBe('refused')
    expect(() => planDecision({ from: 'received', kind: 'access', outcome: 'refused', refusalReason: 'duplicate_request' })).toThrow(ValidationError)
  })
  it('a fulfilment carries no refusal reason', () => {
    expect(() => planDecision({ from: 'verified', kind: 'access', outcome: 'fulfilled', refusalReason: 'duplicate_request' })).toThrow(ValidationError)
  })
  it('a manager can reach exactly these moves (verified to on_hold is made by the hold read)', () => {
    const reached: string[] = []
    for (const from of DSR_STATUSES) {
      const tries: [string, () => { to: string }][] = [
        ['verified', () => planVerification({ from, identityCheck: 'account_login' })],
        ['fulfilled', () => planDecision({ from, kind: 'access', outcome: 'fulfilled' })],
        ['refused', () => planDecision({ from, kind: 'access', outcome: 'refused', refusalReason: 'identity_not_verified' })],
      ]
      for (const [to, attempt] of tries) {
        try { if (attempt().to === to) reached.push(`${from}>${to}`) } catch { /* refused move */ }
      }
    }
    expect(reached.sort()).toEqual(['on_hold>fulfilled', 'on_hold>refused', 'received>refused', 'received>verified', 'verified>fulfilled', 'verified>refused'])
  })
})

describe('holdScopeFor', () => {
  it('a household is held by its own scope, and a whole-cooperative hold covers it too', () => {
    const scope = holdScopeFor('htx-a', 'household', 'hh-1')
    expect(scope).toEqual({ htxId: 'htx-a', scopeType: 'household', scopeId: 'hh-1' })
    const wide = { htxId: 'htx-a', scopeType: 'htx' as const, scopeId: '*', releasedAt: null }
    expect(matchesLegalHold(wide, scope)).toBe(true)
  })
  it.each(['member_user', 'chat_customer'] as const)('%s has no finer scope than the whole cooperative', (type) => {
    expect(holdScopeFor('htx-a', type, 'u-1')).toEqual({ htxId: 'htx-a', scopeType: 'htx', scopeId: '*' })
  })
})
