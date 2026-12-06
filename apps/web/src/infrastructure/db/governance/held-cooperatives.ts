// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { Prisma, type PrismaClient } from '@prisma/client'
import { PolicyCheckUnavailableError } from '@/domain/errors'
import { LegalHoldActiveError, type DeleteHold, type LegalHoldScope } from '@/domain/governance/legal-hold'
import { prisma } from '@/infrastructure/db/prisma.client'
import { isDataLifecycleEnabled } from '@/lib/flags/data-lifecycle'
import { PrismaLegalHoldRepository } from './PrismaLegalHoldRepository'

/*
 * Why a delete cannot slip past a hold placed at the same moment. Every delete that asks the hold first takes `FOR SHARE` on the
 * cooperative's `core.htx_profiles` row(s), in the delete's own transaction, and only then reads the hold (a new statement, so it sees every
 * hold committed before the lock was granted). Placing a hold takes `FOR NO KEY UPDATE` on the same row before it inserts
 * (`PrismaLegalHoldRepository.placeHold`), which conflicts with `FOR SHARE`: a hold being placed makes the delete wait, and a delete in
 * flight makes the placer wait. Lock order everywhere: the cooperative rows (sorted by id) first, data rows after, so one resource orders all.
 */

type Db = Pick<PrismaClient, 'legalHold'>
type Tx = Pick<PrismaClient, '$queryRaw' | 'legalHold'>

/**
 * `htx_code` of every cooperative under an active whole-cooperative hold, in ONE query (the holds table is keyed by `htx_profile_id`; the
 * chat, care and photo-key paths are keyed by `htx_code`, so the profile relation does the mapping). Give `htxCodes` to look at some only.
 * A database error is not caught: the caller must fail closed.
 */
export async function heldHtxCodes(db: Db = prisma, htxCodes?: readonly string[]): Promise<Set<string>> {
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

/** What a person-initiated delete passes down: the cooperative while the switch is on, else nothing (no hold is consulted). */
export function deleteHoldFor(htxProfileId: string): DeleteHold | undefined {
  return isDataLifecycleEnabled() ? { htxId: htxProfileId } : undefined
}

/** `FOR SHARE` on the cooperatives (by code), sorted by id: the first statement of a transaction that deletes after asking the hold. */
export async function lockCooperativesShared(tx: Pick<PrismaClient, '$queryRaw'>, htxCodes: readonly string[]): Promise<void> {
  await tx.$queryRaw`SELECT id FROM core.htx_profiles WHERE htx_code = ANY(${[...htxCodes]}::text[]) ORDER BY id FOR SHARE`
}

/** The condition to put INSIDE a raw DELETE or UPDATE: the row's cooperative has no active whole-cooperative hold. `column` is a fixed name, never input. */
export function notHeldSql(column: 'platform.chat_messages.htx_code' | 'platform.care_requests.htx_code' | 'platform.care_tickets.htx_code'): Prisma.Sql {
  return Prisma.sql`NOT EXISTS (
    SELECT 1 FROM core.legal_holds h JOIN core.htx_profiles p ON p.id = h.htx_profile_id
    WHERE p.htx_code = ${Prisma.raw(column)} AND h.released_at IS NULL AND h.scope_type = 'htx' AND h.scope_id = '*')`
}

const REFUSED_VI = 'Dữ liệu này đang bị phong tỏa pháp lý nên chưa thể xóa.'
const UNAVAILABLE_VI = 'Chưa kiểm tra được phong tỏa pháp lý của dữ liệu này nên chưa xóa. Vui lòng thử lại sau.'

/**
 * First step of a person's delete, inside the delete's transaction: locks the cooperative `FOR SHARE`, then refuses (409, plain sentence, no
 * ids) while a hold covers the household of the row (a whole-cooperative hold covers it too), else the cooperative. A failed read, or an
 * unknown cooperative, refuses as well (503): a hold we could not read is treated as a hold. No `hold` given: nothing happens.
 */
export async function lockAndAssertNotHeld(tx: Tx, hold: DeleteHold | undefined, householdId?: string | null): Promise<void> {
  if (!hold) return
  if (!hold.htxId) throw new PolicyCheckUnavailableError(UNAVAILABLE_VI)
  const scope: LegalHoldScope = householdId
    ? { htxId: hold.htxId, scopeType: 'household', scopeId: householdId }
    : { htxId: hold.htxId, scopeType: 'htx', scopeId: '*' }
  let held: boolean
  try {
    await tx.$queryRaw`SELECT id FROM core.htx_profiles WHERE id = ${hold.htxId} FOR SHARE`
    held = await new PrismaLegalHoldRepository(tx as unknown as PrismaClient).isHeld(scope)
  } catch {
    throw new PolicyCheckUnavailableError(UNAVAILABLE_VI)
  }
  if (held) throw new LegalHoldActiveError(scope, REFUSED_VI, { hideScope: true })
}

/**
 * How long the transaction of `ifNotHeld` may stay open. Prisma's default is 5 seconds; one object-store delete normally takes well under a
 * second, so 30 seconds covers a slow store without keeping a pool connection and a cooperative lock open for long. A store slower than
 * this rolls the transaction back and frees the lock while the object may still be going: that gap is documented in rules-and-limits.md.
 */
export const OBJECT_DELETE_TX_TIMEOUT_MS = 30_000

/**
 * Runs `action` only while the cooperative is not under a whole-cooperative hold, with the cooperative locked `FOR SHARE` for the whole action
 * (an object-store delete cannot join a database transaction, so the lock is what makes the check exact). Returns false when it was held.
 * A failed read throws: the caller fails closed.
 */
export async function ifNotHeld(htxCode: string, action: () => Promise<void>, db: PrismaClient = prisma): Promise<boolean> {
  return db.$transaction(async (tx) => {
    await lockCooperativesShared(tx, [htxCode])
    if ((await heldHtxCodes(tx, [htxCode])).has(htxCode)) return false
    await action()
    return true
  }, { timeout: OBJECT_DELETE_TX_TIMEOUT_MS, maxWait: OBJECT_DELETE_TX_TIMEOUT_MS })
}
