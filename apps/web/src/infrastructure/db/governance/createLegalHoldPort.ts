// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { PrismaClient } from '@prisma/client'
import { ForbiddenError } from '@/domain/errors'
import type { LegalHoldPort } from '@/domain/governance/legal-hold'
import { isDataLifecycleEnabled } from '@/lib/flags/data-lifecycle'
import { PrismaLegalHoldRepository } from './PrismaLegalHoldRepository'

const refuse = () =>
  new ForbiddenError('Phong tỏa pháp lý chưa được bật (DXOS_DATA_LIFECYCLE đang tắt).', 'DATA_LIFECYCLE_DISABLED')

/** Flag off: nothing is held and no hold can be placed or released, so real data is never touched (PO item 17). */
const disabledPort: LegalHoldPort = {
  isHeld: async () => false,
  placeHold: async () => {
    throw refuse()
  },
  releaseHold: async () => {
    throw refuse()
  },
}

/** The flag is read at call time, so a caller that builds the port per request follows it. */
export function createLegalHoldPort(prisma: PrismaClient): LegalHoldPort {
  return isDataLifecycleEnabled() ? new PrismaLegalHoldRepository(prisma) : disabledPort
}
