// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { PolicyCheckUnavailableError } from '@/domain/errors'
import { assertNotHeld, LegalHoldActiveError, type LegalHoldPort, type LegalHoldScope } from '@/domain/governance/legal-hold'

/** Given to a delete use case only while `DXOS_DATA_LIFECYCLE` is on; without it the use case consults no hold. */
export interface DeleteHold {
  port: Pick<LegalHoldPort, 'isHeld'>
  htxId: string
}

/**
 * Before a person deletes a row: refuses (`LegalHoldActiveError`, 409) while a hold covers it. The household of the row when it has one
 * (a cooperative-wide hold covers that scope too), else the cooperative. A failed lookup, or an unknown cooperative, refuses as well
 * (503): a hold we could not read is treated as a hold.
 */
export async function assertDeleteAllowed(hold: DeleteHold | undefined, householdId?: string | null): Promise<void> {
  if (!hold) return
  const unavailable = () => new PolicyCheckUnavailableError('Chưa kiểm tra được phong tỏa pháp lý của dữ liệu này nên chưa xóa. Vui lòng thử lại sau.')
  if (!hold.htxId) throw unavailable()
  const scope: LegalHoldScope = householdId
    ? { htxId: hold.htxId, scopeType: 'household', scopeId: householdId }
    : { htxId: hold.htxId, scopeType: 'htx', scopeId: '*' }
  try {
    await assertNotHeld(hold.port, scope)
  } catch (err) {
    if (err instanceof LegalHoldActiveError) throw err
    throw unavailable()
  }
}
