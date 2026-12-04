// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ConflictError } from '@/domain/errors'

export const LEGAL_HOLD_SCOPE_TYPES = [
  'htx',
  'household',
  'lot',
  'settlement_period',
  'document',
] as const

export type LegalHoldScopeType = (typeof LEGAL_HOLD_SCOPE_TYPES)[number]

export interface LegalHoldScope {
  htxId: string
  scopeType: LegalHoldScopeType
  scopeId: string
}

export interface LegalHoldRecord {
  id: string
  htxId: string
  scopeType: LegalHoldScopeType
  scopeId: string
  reason: string
  placedBy: string
  placedAt: Date
  releasedBy: string | null
  releasedAt: Date | null
  metadata: Record<string, unknown>
}

export interface PlaceLegalHoldInput {
  htxId: string
  scopeType: LegalHoldScopeType
  scopeId: string
  reason: string
  placedBy: string
  metadata?: Record<string, unknown>
}

export interface ReleaseLegalHoldInput {
  id: string
  htxId: string
  releasedBy: string
}

export class LegalHoldActiveError extends ConflictError {
  readonly scope: LegalHoldScope

  /** `hideScope` keeps the ids out of the answer body (a person deleting their own row is not told internal ids). */
  constructor(scope: LegalHoldScope, message?: string, opts?: { hideScope?: boolean }) {
    super(
      'LEGAL_HOLD_ACTIVE',
      message ??
        `Dữ liệu thuộc phạm vi ${scope.scopeType}:${scope.scopeId} của HTX ${scope.htxId} đang bị phong tỏa pháp lý (Legal Hold).`,
      opts?.hideScope ? {} : { htxId: scope.htxId, scopeType: scope.scopeType, scopeId: scope.scopeId },
    )
    this.name = 'LegalHoldActiveError'
    this.scope = scope
  }
}

export interface LegalHoldPort {
  isHeld(scope: LegalHoldScope): Promise<boolean>
  placeHold(input: PlaceLegalHoldInput): Promise<LegalHoldRecord>
  releaseHold(input: ReleaseLegalHoldInput): Promise<LegalHoldRecord | null>
}

/**
 * Pure predicate checking whether an active hold covers the requested scope:
 * either an exact `(htxId, scopeType, scopeId)` match or a cooperative-wide
 * wildcard hold (`scopeType === 'htx' && scopeId === '*'`).
 */
export function matchesLegalHold(
  hold: Pick<LegalHoldRecord, 'htxId' | 'scopeType' | 'scopeId' | 'releasedAt'>,
  scope: LegalHoldScope,
): boolean {
  return (
    hold.releasedAt == null &&
    hold.htxId === scope.htxId &&
    ((hold.scopeType === scope.scopeType && hold.scopeId === scope.scopeId) ||
      (hold.scopeType === 'htx' && hold.scopeId === '*'))
  )
}

/** Throws `LegalHoldActiveError` when `port.isHeld(scope)` returns `true`. */
export async function assertNotHeld(
  port: Pick<LegalHoldPort, 'isHeld'>,
  scope: LegalHoldScope,
): Promise<void> {
  if (await port.isHeld(scope)) {
    throw new LegalHoldActiveError(scope)
  }
}

/** Given to a person-initiated delete (journal entry, parcel) only while `DXOS_DATA_LIFECYCLE` is on: the repository checks the hold in the delete's own transaction. */
export interface DeleteHold {
  htxId: string
}
