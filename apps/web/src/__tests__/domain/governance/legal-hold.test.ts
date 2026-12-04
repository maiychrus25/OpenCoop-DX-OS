/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import {
  assertNotHeld,
  LEGAL_HOLD_SCOPE_TYPES,
  LegalHoldActiveError,
  matchesLegalHold,
  type LegalHoldPort,
  type LegalHoldRecord,
  type LegalHoldScope,
} from '@/domain/governance/legal-hold'
import { isDataLifecycleEnabled } from '@/lib/flags/data-lifecycle'

describe('DXOS_DATA_LIFECYCLE feature flag', () => {
  const original = process.env.DXOS_DATA_LIFECYCLE

  afterEach(() => {
    if (original === undefined) {
      delete process.env.DXOS_DATA_LIFECYCLE
    } else {
      process.env.DXOS_DATA_LIFECYCLE = original
    }
  })

  test('defaults to false when unset or non-truthy', () => {
    delete process.env.DXOS_DATA_LIFECYCLE
    expect(isDataLifecycleEnabled()).toBe(false)

    process.env.DXOS_DATA_LIFECYCLE = '0'
    expect(isDataLifecycleEnabled()).toBe(false)

    process.env.DXOS_DATA_LIFECYCLE = 'false'
    expect(isDataLifecycleEnabled()).toBe(false)
  })

  test('returns true only when DXOS_DATA_LIFECYCLE is "1" or "true"', () => {
    process.env.DXOS_DATA_LIFECYCLE = '1'
    expect(isDataLifecycleEnabled()).toBe(true)

    process.env.DXOS_DATA_LIFECYCLE = 'true'
    expect(isDataLifecycleEnabled()).toBe(true)

    process.env.DXOS_DATA_LIFECYCLE = ' TRUE '
    expect(isDataLifecycleEnabled()).toBe(true)
  })
})

describe('LegalHold domain contract', () => {
  const baseScope: LegalHoldScope = {
    htxId: 'htx-tc',
    scopeType: 'document',
    scopeId: 'para/TC/Areas/doc.pdf',
  }

  const baseHold: LegalHoldRecord = {
    id: 'hold-1',
    htxId: 'htx-tc',
    scopeType: 'document',
    scopeId: 'para/TC/Areas/doc.pdf',
    reason: 'Tranh chấp hợp đồng thu mua',
    placedBy: 'user-admin',
    placedAt: new Date('2026-12-04T00:00:00Z'),
    releasedBy: null,
    releasedAt: null,
    metadata: {},
  }

  test('supports the 5 canonical scope types', () => {
    expect(LEGAL_HOLD_SCOPE_TYPES).toEqual([
      'htx',
      'household',
      'lot',
      'settlement_period',
      'document',
    ])
  })

  test('matchesLegalHold matches exact active scope', () => {
    expect(matchesLegalHold(baseHold, baseScope)).toBe(true)
  })

  test('matchesLegalHold matches cooperative-wide wildcard hold', () => {
    const htxWildcard = { ...baseHold, scopeType: 'htx' as const, scopeId: '*' }
    expect(matchesLegalHold(htxWildcard, baseScope)).toBe(true)
    expect(
      matchesLegalHold(htxWildcard, { htxId: 'htx-tc', scopeType: 'household', scopeId: 'hh-1' }),
    ).toBe(true)
  })

  test('matchesLegalHold ignores released holds and other tenants or scopes', () => {
    expect(
      matchesLegalHold({ ...baseHold, releasedAt: new Date('2026-12-04T01:00:00Z') }, baseScope),
    ).toBe(false)
    expect(matchesLegalHold({ ...baseHold, htxId: 'htx-st' }, baseScope)).toBe(false)
    expect(
      matchesLegalHold({ ...baseHold, scopeId: 'para/TC/Areas/other.pdf' }, baseScope),
    ).toBe(false)
    expect(
      matchesLegalHold({ ...baseHold, scopeType: 'lot', scopeId: 'LOT-1' }, baseScope),
    ).toBe(false)
    expect(
      matchesLegalHold(
        { ...baseHold, scopeType: 'htx', scopeId: '*' },
        { ...baseScope, htxId: 'htx-st' },
      ),
    ).toBe(false)
  })

  test('assertNotHeld throws LegalHoldActiveError when held and resolves when clear', async () => {
    const heldPort: Pick<LegalHoldPort, 'isHeld'> = { isHeld: jest.fn().mockResolvedValue(true) }
    await expect(assertNotHeld(heldPort, baseScope)).rejects.toThrow(LegalHoldActiveError)

    try {
      await assertNotHeld(heldPort, baseScope)
    } catch (err) {
      expect(err).toBeInstanceOf(LegalHoldActiveError)
      expect((err as LegalHoldActiveError).code).toBe('LEGAL_HOLD_ACTIVE')
      expect((err as LegalHoldActiveError).scope).toEqual(baseScope)
    }

    const clearPort: Pick<LegalHoldPort, 'isHeld'> = { isHeld: jest.fn().mockResolvedValue(false) }
    await expect(assertNotHeld(clearPort, baseScope)).resolves.toBeUndefined()
  })
})
