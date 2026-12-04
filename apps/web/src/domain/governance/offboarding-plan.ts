// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ConflictError, ValidationError } from '@/domain/errors'
import { isDataProvenance, type DataProvenance } from '@/domain/shared/data-provenance'

export const DEFAULT_PILOT_REVOCATION_TARGET_SECONDS = 900

export const OFFBOARDING_REVOCATION_SURFACES = [
  'keycloak_sessions_and_tokens',
  'messaging_channels_telegram_zalo',
  'plugin_enablements_and_webhooks',
  'ai_agent_schedules_and_autopilot',
  'task_and_step_owner_handoff',
] as const

export type OffboardingRevocationSurface = (typeof OFFBOARDING_REVOCATION_SURFACES)[number]

export type OffboardingTargetScope = 'user' | 'tenant'

export type DataRetentionAction = 'preserve_under_legal_hold' | 'standard_retention_schedule'

export interface OffboardingRequest {
  htxId: string
  targetScope: OffboardingTargetScope
  subjectId: string
  ownerHandoffUserId?: string | null
  requestedBy: string
  approvedBy: string
  activeTaskIds: string[]
  activeLegalHold: boolean
  dataStatus?: DataProvenance
}

export interface OffboardingStep {
  order: number
  surface: OffboardingRevocationSurface
  action: string
  executeImmediately: boolean
  targetScope: OffboardingTargetScope
  subjectId: string
  details: string
}

export interface OffboardingPlan {
  htxId: string
  targetScope: OffboardingTargetScope
  subjectId: string
  ownerHandoffUserId: string | null
  requestedBy: string
  approvedBy: string
  dataStatus: DataProvenance
  activeLegalHold: boolean
  dataRetentionAction: DataRetentionAction
  allowDataPurge: boolean
  revokedSurfaces: readonly OffboardingRevocationSurface[]
  steps: readonly OffboardingStep[]
  handedOffTaskIds: readonly string[]
  orphanTasksRemaining: 0
  targetClassification: 'pilot_reference_target_not_sla'
}

export interface RevocationTargetEvaluation {
  elapsedSeconds: number
  pilotTargetSeconds: number
  withinPilotTarget: boolean
  targetClassification: 'pilot_reference_target_not_sla'
}

export class OffboardingApprovalError extends ValidationError {
  constructor(message: string) {
    super(message, 'OFFBOARDING_APPROVAL_REQUIRED')
    this.name = 'OffboardingApprovalError'
  }
}

export class OrphanTaskHandoffError extends ConflictError {
  constructor(
    readonly subjectId: string,
    readonly activeTaskIds: readonly string[],
    message?: string,
  ) {
    super(
      'ORPHAN_TASK_HANDOFF',
      message ??
        `Không thể thu hồi quyền cho '${subjectId}' khi còn ${activeTaskIds.length} tác vụ đang mở mà chưa chỉ định người nhận bàn giao hợp lệ khác chủ thể.`,
      { subjectId, activeTaskCount: activeTaskIds.length },
    )
    this.name = 'OrphanTaskHandoffError'
  }
}

function requireNonEmpty(value: string | null | undefined, field: string): string {
  const trimmed = typeof value === 'string' ? value.trim() : ''
  if (!trimmed) {
    throw new ValidationError(`Thiếu trường bắt buộc '${field}' trong yêu cầu offboarding.`)
  }
  return trimmed
}

/**
 * Build a deterministic, pure offboarding & access revocation plan (WP23-03 / PF-65, PF-67).
 * Enforces mandatory approval, zero orphan tasks via explicit handoff, ordered 5-surface
 * immediate revocation, and legal-hold preservation without blocking access revocation.
 */
export function buildOffboardingPlan(request: OffboardingRequest): OffboardingPlan {
  const requestedBy = (request.requestedBy ?? '').trim()
  const approvedBy = (request.approvedBy ?? '').trim()
  if (!requestedBy || !approvedBy) {
    throw new OffboardingApprovalError(
      'Yêu cầu offboarding phải có đủ requestedBy và approvedBy hợp lệ.',
    )
  }

  const htxId = requireNonEmpty(request.htxId, 'htxId')
  const subjectId = requireNonEmpty(request.subjectId, 'subjectId')
  if (request.targetScope !== 'user' && request.targetScope !== 'tenant') {
    throw new ValidationError(`targetScope không hợp lệ: ${String(request.targetScope)}`)
  }

  const normalizedTasks = request.activeTaskIds.map((taskId) => taskId.trim()).filter(Boolean)
  if (normalizedTasks.length !== request.activeTaskIds.length) {
    throw new ValidationError('activeTaskIds không được chứa mã tác vụ rỗng.')
  }

  const rawHandoff = typeof request.ownerHandoffUserId === 'string' ? request.ownerHandoffUserId.trim() : ''
  const ownerHandoffUserId = rawHandoff || null

  if (normalizedTasks.length > 0 && (!ownerHandoffUserId || ownerHandoffUserId === subjectId)) {
    throw new OrphanTaskHandoffError(subjectId, normalizedTasks)
  }

  const dataStatus: DataProvenance =
    request.dataStatus !== undefined
      ? isDataProvenance(request.dataStatus)
        ? request.dataStatus
        : (() => {
            throw new ValidationError(`dataStatus không hợp lệ: ${String(request.dataStatus)}`)
          })()
      : 'insufficient_evidence'

  const dataRetentionAction: DataRetentionAction = request.activeLegalHold
    ? 'preserve_under_legal_hold'
    : 'standard_retention_schedule'

  const scopeLabel = request.targetScope === 'tenant' ? `HTX ${htxId}` : `tài khoản ${subjectId}`
  const handoffSummary =
    normalizedTasks.length > 0
      ? `Chuyển giao ${normalizedTasks.length} tác vụ mở (${normalizedTasks.join(', ')}) và step owner sang '${ownerHandoffUserId}'.`
      : 'Không có tác vụ mở cần bàn giao; xác nhận orphanTasksRemaining = 0.'

  const steps: OffboardingStep[] = [
    {
      order: 1,
      surface: 'keycloak_sessions_and_tokens',
      action:
        request.targetScope === 'tenant'
          ? 'disable_tenant_realm_users_and_revoke_sessions'
          : 'disable_user_and_revoke_sso_offline_tokens',
      executeImmediately: true,
      targetScope: request.targetScope,
      subjectId,
      details: `Vô hiệu hóa ${scopeLabel} trên Keycloak, cắt SSO/offline refresh token và ép hết hạn phiên web.`,
    },
    {
      order: 2,
      surface: 'messaging_channels_telegram_zalo',
      action: 'unlink_telegram_and_zalo_bindings',
      executeImmediately: true,
      targetScope: request.targetScope,
      subjectId,
      details: `Đặt unlinked_at trên platform.telegram_links & platform.zalo_links, hủy link code và chặn tin outbox chờ gửi cho ${scopeLabel}.`,
    },
    {
      order: 3,
      surface: 'plugin_enablements_and_webhooks',
      action: 'revoke_plugin_enablements_and_outbox_webhooks',
      executeImmediately: true,
      targetScope: request.targetScope,
      subjectId,
      details: `Thu hồi quyền truy cập mini-app/MCP, vô hiệu hóa subscription webhook ngoài cho ${scopeLabel}.`,
    },
    {
      order: 4,
      surface: 'ai_agent_schedules_and_autopilot',
      action: 'halt_autopilot_and_agent_schedules',
      executeImmediately: true,
      targetScope: request.targetScope,
      subjectId,
      details: `Dừng platform.autopilot (stop_reason = enabler_lost) và hủy các lịch chạy agent liên quan tới ${scopeLabel}.`,
    },
    {
      order: 5,
      surface: 'task_and_step_owner_handoff',
      action: 'reassign_open_staff_tasks_and_step_owners',
      executeImmediately: true,
      targetScope: request.targetScope,
      subjectId,
      details: handoffSummary,
    },
  ]

  return {
    htxId,
    targetScope: request.targetScope,
    subjectId,
    ownerHandoffUserId,
    requestedBy,
    approvedBy,
    dataStatus,
    activeLegalHold: request.activeLegalHold,
    dataRetentionAction,
    allowDataPurge: false,
    revokedSurfaces: [...OFFBOARDING_REVOCATION_SURFACES],
    steps,
    handedOffTaskIds: normalizedTasks,
    orphanTasksRemaining: 0,
    targetClassification: 'pilot_reference_target_not_sla',
  }
}

/**
 * Evaluate measured offboarding revocation duration against the non-SLA pilot reference target.
 */
export function evaluateRevocationTarget(
  startedAt: Date,
  completedAt: Date,
  pilotTargetSeconds: number = DEFAULT_PILOT_REVOCATION_TARGET_SECONDS,
): RevocationTargetEvaluation {
  if (!(startedAt instanceof Date) || Number.isNaN(startedAt.getTime())) {
    throw new ValidationError('startedAt phải là thời điểm Date hợp lệ.')
  }
  if (!(completedAt instanceof Date) || Number.isNaN(completedAt.getTime())) {
    throw new ValidationError('completedAt phải là thời điểm Date hợp lệ.')
  }
  if (!Number.isFinite(pilotTargetSeconds) || pilotTargetSeconds <= 0) {
    throw new ValidationError('pilotTargetSeconds phải là số dương.')
  }

  const diffMs = completedAt.getTime() - startedAt.getTime()
  if (diffMs < 0) {
    throw new ValidationError('completedAt không thể sớm hơn startedAt.')
  }

  const elapsedSeconds = Math.round(diffMs) / 1000
  return {
    elapsedSeconds,
    pilotTargetSeconds,
    withinPilotTarget: elapsedSeconds <= pilotTargetSeconds,
    targetClassification: 'pilot_reference_target_not_sla',
  }
}
