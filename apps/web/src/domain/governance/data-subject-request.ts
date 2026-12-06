// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ConflictError, ValidationError } from '@/domain/errors'
import type { LegalHoldScope } from '@/domain/governance/legal-hold'

// The register of data-subject requests (WP22-04). It records what was asked, who checked the identity and what was decided; it
// never deletes, exports or changes anybody's data. Only ids and codes are stored: no free text, no number of days.

export const DSR_KINDS = ['access', 'export', 'rectify', 'delete'] as const
export const DSR_SUBJECT_TYPES = ['household', 'member_user', 'chat_customer'] as const
export const DSR_CHANNELS = ['in_person', 'phone', 'written', 'online'] as const
export const DSR_STATUSES = ['received', 'verified', 'on_hold', 'fulfilled', 'refused'] as const
export const DSR_IDENTITY_CHECKS = ['id_document_seen', 'known_in_person', 'account_login'] as const
export const DSR_REFUSAL_REASONS = [
  'identity_not_verified',
  'not_the_data_subject',
  'legal_obligation_to_keep',
  'duplicate_request',
  'handled_outside_system',
] as const

export type DsrKind = (typeof DSR_KINDS)[number]
export type DsrSubjectType = (typeof DSR_SUBJECT_TYPES)[number]
export type DsrChannel = (typeof DSR_CHANNELS)[number]
export type DsrStatus = (typeof DSR_STATUSES)[number]
export type DsrIdentityCheck = (typeof DSR_IDENTITY_CHECKS)[number]
export type DsrRefusalReason = (typeof DSR_REFUSAL_REASONS)[number]

/** A request in one of these statuses blocks a second request of the same kind for the same subject. */
export const OPEN_DSR_STATUSES: readonly DsrStatus[] = ['received', 'verified', 'on_hold']

export interface DataSubjectRequestRecord {
  id: string
  kind: DsrKind
  subject_type: DsrSubjectType
  subject_id: string
  received_via: DsrChannel
  status: DsrStatus
  identity_check: DsrIdentityCheck | null
  refusal_reason: DsrRefusalReason | null
  requested_by: string
  verified_by: string | null
  decided_by: string | null
  created_at: Date
  verified_at: Date | null
  decided_at: Date | null
}

export interface RecordDataSubjectRequestInput {
  htxId: string
  kind: DsrKind
  subjectType: DsrSubjectType
  subjectId: string
  receivedVia: DsrChannel
  requestedBy: string
  /** The cooperative's code, needed only to find the cooperative of a chat session. */
  htxCode: string
}

export interface ListDataSubjectRequestsInput {
  htxId: string
  status?: DsrStatus
  kind?: DsrKind
  limit: number
  cursor?: string | null
}

export interface DataSubjectRequestPage {
  items: DataSubjectRequestRecord[]
  next_cursor: string | null
}

export interface DataSubjectRequestPort {
  record(input: RecordDataSubjectRequestInput): Promise<DataSubjectRequestRecord>
  list(input: ListDataSubjectRequestsInput): Promise<DataSubjectRequestPage>
  /** The request of this cooperative, or NotFoundError (the same answer for another cooperative's id). */
  find(input: { htxId: string; id: string }): Promise<DataSubjectRequestRecord>
  verify(input: { htxId: string; id: string; identityCheck: DsrIdentityCheck; verifiedBy: string }): Promise<DataSubjectRequestRecord>
  /** `onHold` true: a legal hold covers the data, the request is (still) on_hold and nothing was decided. */
  decide(input: {
    htxId: string
    id: string
    outcome: 'fulfilled' | 'refused'
    refusalReason?: DsrRefusalReason
    decidedBy: string
  }): Promise<{ request: DataSubjectRequestRecord; onHold: boolean }>
}

/** A plain sentence with no id in it: the person is told only that the data is under a legal hold. */
export class DataSubjectRequestOnHoldError extends ConflictError {
  constructor() {
    super('DSR_ON_HOLD', 'Dữ liệu của người này đang bị phong tỏa pháp lý nên chưa thể chấp thuận yêu cầu xóa. Yêu cầu được giữ ở trạng thái chờ.')
    this.name = 'DataSubjectRequestOnHoldError'
  }
}

export function stateConflict(): ConflictError {
  return new ConflictError('DSR_STATE_CONFLICT', 'Yêu cầu không ở trạng thái cho phép thao tác này.')
}

const isOneOf = <T extends string>(list: readonly T[], value: unknown): value is T => typeof value === 'string' && (list as readonly string[]).includes(value)

export function planVerification(input: { from: DsrStatus; identityCheck: unknown }): { to: 'verified' } {
  if (!isOneOf(DSR_IDENTITY_CHECKS, input.identityCheck)) {
    throw new ValidationError('Cần chọn cách đã xác minh danh tính.', 'DSR_IDENTITY_CHECK_REQUIRED')
  }
  if (input.from !== 'received') throw stateConflict()
  return { to: 'verified' }
}

export interface DecisionPlan {
  to: 'fulfilled' | 'refused'
  refusalReason: DsrRefusalReason | null
  /** True only for a delete request being fulfilled: the legal hold is read before the status changes. */
  readHold: boolean
}

export function planDecision(input: {
  from: DsrStatus
  kind: DsrKind
  outcome: 'fulfilled' | 'refused'
  refusalReason?: unknown
}): DecisionPlan {
  const { from, kind, outcome } = input
  const reason = input.refusalReason ?? null
  if (from !== 'received' && from !== 'verified' && from !== 'on_hold') throw stateConflict()
  if (outcome === 'fulfilled') {
    if (reason !== null) throw new ValidationError('Chấp thuận yêu cầu thì không ghi lý do từ chối.', 'DSR_REFUSAL_REASON_NOT_ALLOWED')
    if (from === 'received') throw stateConflict()
    return { to: 'fulfilled', refusalReason: null, readHold: kind === 'delete' }
  }
  if (!isOneOf(DSR_REFUSAL_REASONS, reason)) {
    throw new ValidationError('Từ chối yêu cầu cần chọn một lý do trong danh sách.', 'DSR_REFUSAL_REASON_REQUIRED')
  }
  if (from === 'received' && reason !== 'identity_not_verified') {
    throw new ValidationError('Yêu cầu chưa xác minh danh tính chỉ có thể bị từ chối vì chưa xác minh được danh tính.', 'DSR_REFUSAL_REASON_INVALID')
  }
  return { to: 'refused', refusalReason: reason, readHold: false }
}

/**
 * The scope a hold must not cover before a delete is agreed. A household has its own scope (a whole-cooperative hold covers it too, as
 * matchesLegalHold says); a member account and a chat customer have no finer scope than the whole cooperative.
 */
export function holdScopeFor(htxId: string, subjectType: DsrSubjectType, subjectId: string): LegalHoldScope {
  if (subjectType === 'household') return { htxId, scopeType: 'household', scopeId: subjectId }
  return { htxId, scopeType: 'htx', scopeId: '*' }
}
