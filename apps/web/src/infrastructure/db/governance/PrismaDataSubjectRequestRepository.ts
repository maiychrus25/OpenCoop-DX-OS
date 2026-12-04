// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { Prisma, type PrismaClient } from '@prisma/client'
import { ConflictError, NotFoundError, PolicyCheckUnavailableError, ValidationError } from '@/domain/errors'
import {
  OPEN_DSR_STATUSES,
  holdScopeFor,
  planDecision,
  planVerification,
  stateConflict,
  type DataSubjectRequestPage,
  type DataSubjectRequestPort,
  type DataSubjectRequestRecord,
  type DsrChannel,
  type DsrIdentityCheck,
  type DsrKind,
  type DsrRefusalReason,
  type DsrStatus,
  type DsrSubjectType,
  type ListDataSubjectRequestsInput,
  type RecordDataSubjectRequestInput,
} from '@/domain/governance/data-subject-request'
import { PrismaLegalHoldRepository } from './PrismaLegalHoldRepository'

type Row = NonNullable<Awaited<ReturnType<PrismaClient['dataSubjectRequest']['findFirst']>>>

const PAGE_MAX = 50
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The cooperative and the legal hold are left out on purpose: the caller needs neither, and a hold id must not reach a body. */
function toRecord(row: Row): DataSubjectRequestRecord {
  return {
    id: row.id,
    kind: row.kind as DsrKind,
    subject_type: row.subject_type as DsrSubjectType,
    subject_id: row.subject_id,
    received_via: row.received_via as DsrChannel,
    status: row.status as DsrStatus,
    identity_check: row.identity_check as DsrIdentityCheck | null,
    refusal_reason: row.refusal_reason as DsrRefusalReason | null,
    requested_by: row.requested_by,
    verified_by: row.verified_by,
    decided_by: row.decided_by,
    created_at: row.created_at,
    verified_at: row.verified_at,
    decided_at: row.decided_at,
  }
}

const duplicateOpen = () => new ConflictError('DSR_DUPLICATE_OPEN', 'Đã có một yêu cầu cùng loại của người này đang được xử lý.')

/**
 * The register of data-subject requests (core.data_subject_requests). It takes the client by injection, as PrismaLegalHoldRepository does.
 * Every statement names the cooperative; every status change is one guarded UPDATE inside one transaction, so two managers deciding at once
 * cannot both win (the loser matches no row and gets a conflict). The table's own trigger refuses any move outside the seven allowed ones.
 */
export class PrismaDataSubjectRequestRepository implements DataSubjectRequestPort {
  constructor(private readonly prisma: PrismaClient) {}

  private async setActor(tx: Prisma.TransactionClient, userId: string): Promise<void> {
    // Read by audit.current_actor(), so the row audit event names the manager.
    await tx.$executeRaw`SELECT set_config('dxos.actor', ${`user:${userId}`}, true)`
  }

  /** True when the subject exists in THIS cooperative. A foreign or unknown id gives the same answer. */
  private async subjectExists(tx: Prisma.TransactionClient, input: RecordDataSubjectRequestInput): Promise<boolean> {
    if (input.subjectType === 'household') {
      return (await tx.household.findFirst({ where: { id: input.subjectId, htx_profile_id: input.htxId }, select: { id: true } })) !== null
    }
    if (input.subjectType === 'member_user') {
      return (await tx.htxMembership.findFirst({ where: { keycloak_user_id: input.subjectId, htx_profile_id: input.htxId }, select: { id: true } })) !== null
    }
    // A chat session carries the cooperative's code, not its id.
    if (!UUID.test(input.subjectId)) return false
    const found = await tx.$queryRaw<{ id: string }[]>`
      SELECT id::text AS id FROM platform.chat_sessions WHERE id = ${input.subjectId}::uuid AND htx_code = ${input.htxCode}`
    return found.length > 0
  }

  async record(input: RecordDataSubjectRequestInput): Promise<DataSubjectRequestRecord> {
    return this.prisma.$transaction(async (tx) => {
      if (!(await this.subjectExists(tx, input))) throw new NotFoundError()
      const open = await tx.dataSubjectRequest.findFirst({
        where: {
          htx_profile_id: input.htxId, kind: input.kind, subject_type: input.subjectType, subject_id: input.subjectId,
          status: { in: [...OPEN_DSR_STATUSES] },
        },
        select: { id: true },
      })
      if (open) throw duplicateOpen()
      await this.setActor(tx, input.requestedBy)
      try {
        const row = await tx.dataSubjectRequest.create({
          data: {
            htx_profile_id: input.htxId, kind: input.kind, subject_type: input.subjectType, subject_id: input.subjectId,
            received_via: input.receivedVia, requested_by: input.requestedBy,
          },
        })
        return toRecord(row)
      } catch (err) {
        // The partial unique index dsr_one_open_per_subject_idx closes the race the read above cannot.
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw duplicateOpen()
        throw err
      }
    })
  }

  async list(input: ListDataSubjectRequestsInput): Promise<DataSubjectRequestPage> {
    const limit = Math.min(PAGE_MAX, Math.max(1, Math.trunc(input.limit)))
    if (input.cursor) {
      const cursorRow = await this.prisma.dataSubjectRequest.findFirst({ where: { id: input.cursor, htx_profile_id: input.htxId }, select: { id: true } })
      if (!cursorRow) throw new ValidationError('Con trỏ trang không hợp lệ.', 'DSR_CURSOR_INVALID')
    }
    const rows = await this.prisma.dataSubjectRequest.findMany({
      where: { htx_profile_id: input.htxId, ...(input.status ? { status: input.status } : {}), ...(input.kind ? { kind: input.kind } : {}) },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
    })
    const items = rows.slice(0, limit).map(toRecord)
    return { items, next_cursor: rows.length > limit ? items[items.length - 1].id : null }
  }

  /** The request of this cooperative, or 404 (the same answer for another cooperative's id). */
  private async load(tx: Prisma.TransactionClient, htxId: string, id: string): Promise<Row> {
    const row = await tx.dataSubjectRequest.findFirst({ where: { id, htx_profile_id: htxId } })
    if (!row) throw new NotFoundError()
    return row
  }

  async find(input: { htxId: string; id: string }): Promise<DataSubjectRequestRecord> {
    const row = await this.prisma.dataSubjectRequest.findFirst({ where: { id: input.id, htx_profile_id: input.htxId } })
    if (!row) throw new NotFoundError()
    return toRecord(row)
  }

  private async reload(tx: Prisma.TransactionClient, htxId: string, id: string): Promise<DataSubjectRequestRecord> {
    return toRecord(await this.load(tx, htxId, id))
  }

  async verify(input: { htxId: string; id: string; identityCheck: DsrIdentityCheck; verifiedBy: string }): Promise<DataSubjectRequestRecord> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.load(tx, input.htxId, input.id)
      const plan = planVerification({ from: row.status as DsrStatus, identityCheck: input.identityCheck })
      await this.setActor(tx, input.verifiedBy)
      const { count } = await tx.dataSubjectRequest.updateMany({
        where: { id: input.id, htx_profile_id: input.htxId, status: row.status },
        data: { status: plan.to, identity_check: input.identityCheck, verified_by: input.verifiedBy, verified_at: new Date() },
      })
      if (count === 0) throw stateConflict()
      return this.reload(tx, input.htxId, input.id)
    })
  }

  /**
   * The hold read of a delete request runs in the same transaction as the status change. A hold that cannot be read counts as a hold:
   * nothing changes and the caller gets a 503. Held: the request is (or stays) on_hold, the transaction commits and onHold is true.
   */
  private async activeHoldId(tx: Prisma.TransactionClient, row: Row): Promise<string | null> {
    const scope = holdScopeFor(row.htx_profile_id, row.subject_type as DsrSubjectType, row.subject_id)
    try {
      // Shared lock on the cooperative row before the hold read: closes the race with a hold placed meanwhile only together with the lock in placeHold (other branch).
      await tx.$executeRaw`SELECT 1 FROM core.htx_profiles WHERE id = ${row.htx_profile_id} FOR SHARE`
      if (!(await new PrismaLegalHoldRepository(tx as unknown as PrismaClient).isHeld(scope))) return null
      const hold = await tx.legalHold.findFirst({
        where: {
          htx_profile_id: scope.htxId, released_at: null,
          OR: [{ scope_type: scope.scopeType, scope_id: scope.scopeId }, { scope_type: 'htx', scope_id: '*' }],
        },
        orderBy: { placed_at: 'asc' },
        select: { id: true },
      })
      // Held a moment ago and gone now: not a clean answer either way.
      if (!hold) throw new Error('hold vanished between two reads')
      return hold.id
    } catch {
      throw new PolicyCheckUnavailableError('Chưa kiểm tra được phong tỏa pháp lý. Vui lòng thử lại sau.')
    }
  }

  async decide(input: {
    htxId: string
    id: string
    outcome: 'fulfilled' | 'refused'
    refusalReason?: DsrRefusalReason
    decidedBy: string
  }): Promise<{ request: DataSubjectRequestRecord; onHold: boolean }> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.load(tx, input.htxId, input.id)
      const plan = planDecision({ from: row.status as DsrStatus, kind: row.kind as DsrKind, outcome: input.outcome, refusalReason: input.refusalReason })
      await this.setActor(tx, input.decidedBy)
      if (plan.readHold) {
        const holdId = await this.activeHoldId(tx, row)
        if (holdId !== null) {
          if (row.status === 'verified') {
            const { count } = await tx.dataSubjectRequest.updateMany({
              where: { id: input.id, htx_profile_id: input.htxId, status: 'verified' },
              data: { status: 'on_hold', legal_hold_id: holdId },
            })
            if (count === 0) throw stateConflict()
          }
          return { request: await this.reload(tx, input.htxId, input.id), onHold: true }
        }
      }
      const { count } = await tx.dataSubjectRequest.updateMany({
        where: { id: input.id, htx_profile_id: input.htxId, status: row.status },
        // The hold link belongs to on_hold only; the audit log keeps the old value.
        data: { status: plan.to, refusal_reason: plan.refusalReason, legal_hold_id: null, decided_by: input.decidedBy, decided_at: new Date() },
      })
      if (count === 0) throw stateConflict()
      return { request: await this.reload(tx, input.htxId, input.id), onHold: false }
    })
  }
}
