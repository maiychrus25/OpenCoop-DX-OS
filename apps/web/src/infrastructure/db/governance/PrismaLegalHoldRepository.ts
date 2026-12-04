// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { Prisma, PrismaClient } from '@prisma/client'
import { ValidationError } from '@/domain/errors'
import {
  LEGAL_HOLD_SCOPE_TYPES,
  type LegalHoldPort,
  type LegalHoldRecord,
  type LegalHoldScope,
  type LegalHoldScopeType,
  type PlaceLegalHoldInput,
  type ReleaseLegalHoldInput,
} from '@/domain/governance/legal-hold'

type LegalHoldRow = NonNullable<Awaited<ReturnType<PrismaClient['legalHold']['findUnique']>>>

function toRecord(row: LegalHoldRow): LegalHoldRecord {
  return {
    id: row.id,
    htxId: row.htx_profile_id,
    scopeType: row.scope_type as LegalHoldScopeType,
    scopeId: row.scope_id,
    reason: row.reason,
    placedBy: row.placed_by,
    placedAt: row.placed_at,
    releasedBy: row.released_by,
    releasedAt: row.released_at,
    metadata: (row.metadata ?? {}) as Record<string, unknown>,
  }
}

/** Prisma drops a where key whose value is undefined, which would widen the query to every cooperative or hold. */
function requireText(name: string, value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ValidationError(`Thiếu ${name} của phong tỏa pháp lý.`, 'LEGAL_HOLD_ARGUMENT_REQUIRED')
  }
  return value
}

export class PrismaLegalHoldRepository implements LegalHoldPort {
  constructor(private readonly prisma: PrismaClient) {}

  /** One query: an active exact match, or the active cooperative-wide hold, of the same cooperative only. */
  async isHeld(scope: LegalHoldScope): Promise<boolean> {
    requireText('htxId', scope?.htxId)
    requireText('scopeType', scope.scopeType)
    requireText('scopeId', scope.scopeId)
    const hit = await this.prisma.legalHold.findFirst({
      where: {
        htx_profile_id: scope.htxId,
        released_at: null,
        OR: [{ scope_type: scope.scopeType, scope_id: scope.scopeId }, { scope_type: 'htx', scope_id: '*' }],
      },
      select: { id: true },
    })
    return hit !== null
  }

  async placeHold(input: PlaceLegalHoldInput): Promise<LegalHoldRecord> {
    requireText('htxId', input?.htxId)
    requireText('placedBy', input.placedBy)
    const reason = typeof input.reason === 'string' ? input.reason.trim() : ''
    if (!reason) throw new ValidationError('Cần ghi lý do phong tỏa pháp lý.', 'LEGAL_HOLD_REASON_REQUIRED')
    if (!(LEGAL_HOLD_SCOPE_TYPES as readonly string[]).includes(input.scopeType)) {
      throw new ValidationError('Loại phạm vi phong tỏa không hợp lệ.', 'LEGAL_HOLD_SCOPE_INVALID')
    }
    requireText('scopeId', input.scopeId)
    // The whole-cooperative hold is exactly ('htx', '*'); the database has the same two CHECKs.
    if ((input.scopeType === 'htx') !== (input.scopeId === '*')) {
      throw new ValidationError("Phong tỏa toàn HTX phải là ('htx', '*') và chỉ phạm vi đó được dùng '*'.", 'LEGAL_HOLD_SCOPE_INVALID')
    }
    // The cooperative row is locked before the insert: a delete that asked the hold holds it `FOR SHARE` until it commits, so a hold placed
    // at the same moment waits for it, and a delete that starts while the hold is uncommitted waits for the hold (held-cooperatives.ts).
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM core.htx_profiles WHERE id = ${input.htxId} FOR NO KEY UPDATE`
      return tx.legalHold.create({
        data: {
          htx_profile_id: input.htxId,
          scope_type: input.scopeType,
          scope_id: input.scopeId,
          reason,
          placed_by: input.placedBy,
          metadata: (input.metadata ?? {}) as Prisma.InputJsonObject,
        },
      })
    })
    return toRecord(row)
  }

  /** Only an active row of this cooperative is touched; the row is kept, never deleted. */
  async releaseHold(input: ReleaseLegalHoldInput): Promise<LegalHoldRecord | null> {
    requireText('id', input?.id)
    requireText('htxId', input.htxId)
    requireText('releasedBy', input.releasedBy)
    const { count } = await this.prisma.legalHold.updateMany({
      where: { id: input.id, htx_profile_id: input.htxId, released_at: null },
      data: { released_by: input.releasedBy, released_at: new Date() },
    })
    if (count === 0) return null
    const row = await this.prisma.legalHold.findUnique({ where: { id: input.id } })
    return row ? toRecord(row) : null
  }
}
