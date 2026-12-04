// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { PrismaClient } from '@prisma/client'
import type { DeleteHold } from '@/application/governance/delete-hold-guard'
import type { LegalHoldPort } from '@/domain/governance/legal-hold'
import { prisma } from '@/infrastructure/db/prisma.client'
import { isDataLifecycleEnabled } from '@/lib/flags/data-lifecycle'
import { createLegalHoldPort } from './createLegalHoldPort'

/**
 * `htx_code` of every cooperative under an active whole-cooperative hold, in ONE query (the holds table is keyed by `htx_profile_id`; the
 * chat, care and photo-key paths are keyed by `htx_code`, so the profile relation does the mapping). Give `htxCodes` to look at some only.
 * A database error is not caught: the caller must fail closed.
 */
export async function heldHtxCodes(db: PrismaClient = prisma, htxCodes?: readonly string[]): Promise<Set<string>> {
  const rows = await db.legalHold.findMany({
    where: {
      released_at: null,
      scope_type: 'htx',
      scope_id: '*',
      ...(htxCodes ? { htx_profile: { htx_code: { in: [...htxCodes] } } } : {}),
    },
    select: { htx_profile: { select: { htx_code: true } } },
  })
  return new Set(rows.map((r) => r.htx_profile.htx_code))
}

/** The hold port for a delete path, or `undefined` while `DXOS_DATA_LIFECYCLE` is off, so with the switch off no hold is ever consulted. */
export function holdPortWhenEnabled(db: PrismaClient = prisma): Pick<LegalHoldPort, 'isHeld'> | undefined {
  return isDataLifecycleEnabled() ? createLegalHoldPort(db) : undefined
}

/** What a person-initiated delete passes to its use case: the hold of this cooperative while the switch is on, else nothing. */
export function deleteHoldFor(htxProfileId: string, db: PrismaClient = prisma): DeleteHold | undefined {
  const port = holdPortWhenEnabled(db)
  return port ? { port, htxId: htxProfileId } : undefined
}
