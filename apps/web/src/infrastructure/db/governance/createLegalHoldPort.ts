// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { PrismaClient } from '@prisma/client'
import { ForbiddenError } from '@/domain/errors'
import type { LegalHoldPort } from '@/domain/governance/legal-hold'
import { isDataLifecycleEnabled } from '@/lib/flags/data-lifecycle'
import { PrismaLegalHoldRepository } from './PrismaLegalHoldRepository'

const refuse = () =>
  new ForbiddenError('Phong tỏa pháp lý chưa được bật (DXOS_DATA_LIFECYCLE đang tắt).', 'DATA_LIFECYCLE_DISABLED')

/**
 * Flag off: no hold can be placed or released, but isHeld still asks the table, so a hold placed while the flag was on keeps
 * protecting after a config rollback (it never fails open). With nothing placed the answer is false (PO item 17).
 */
export function createLegalHoldPort(prisma: PrismaClient): LegalHoldPort {
  const repository = new PrismaLegalHoldRepository(prisma)
  if (isDataLifecycleEnabled()) return repository
  return {
    isHeld: (scope) => repository.isHeld(scope),
    placeHold: async () => {
      throw refuse()
    },
    releaseHold: async () => {
      throw refuse()
    },
  }
}
