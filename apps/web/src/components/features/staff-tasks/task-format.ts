// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { HandoverReasonCode } from '@/domain/agent/ports/StaffTaskRepository'
import type { OrphanReason, SourceRefKind, TaskStatus } from './types'

export const SOURCE_LABEL: Record<string, string> = {
  'care.complaint': 'Khiếu nại',
  'care.handoff': 'Khách chờ',
  'harvest.approve': 'Thu hoạch',
  'disease.inspection': 'Kiểm tra bệnh',
  'notification.households': 'Tưới',
}

/** The link to what a task came from, named as the other screens name it ("Phiếu cân", "Quyết toán", "Đề xuất AI"). */
export const SOURCE_LINK_LABEL: Record<SourceRefKind, string> = {
  conversation: 'Mở hội thoại',
  settlement: 'Mở quyết toán',
  leaf_ticket: 'Mở phiếu cân',
  proposal: 'Mở đề xuất AI',
}

/** The five codes of WP05-04 in the order the dialog shows them; the labels are the plain copy for each. */
export const HANDOVER_REASON_LABEL: Record<HandoverReasonCode, string> = {
  absence: 'Vắng mặt, không làm được',
  workload: 'Quá tải, không đủ thời gian',
  wrong_person: 'Giao nhầm người',
  role_change: 'Đổi vai trò hoặc phân công',
  left_cooperative: 'Đã rời HTX',
}

/** A kind the screen does not know still gets a name, so no link renders unnamed. */
export function sourceLinkLabel(kind: string): string {
  return Object.prototype.hasOwnProperty.call(SOURCE_LINK_LABEL, kind) ? SOURCE_LINK_LABEL[kind as SourceRefKind] : 'Mở nguồn'
}

/** The refusal codes of `POST /api/staff-tasks/reassign-bulk` (`not_moved[].reason`), in plain Vietnamese. */
const NOT_MOVED_LABEL: Record<string, string> = {
  ROLE_CANNOT_HOLD: 'Người nhận không đúng vai cho việc của bước này, nên việc vẫn ở người cũ.',
  ACCEPTOR_IS_TARGET: 'Người nhận là người duy nhất có thể nghiệm thu việc này, nên không thể giao cho họ.',
  CHANGED: 'Việc vừa được cập nhật ở nơi khác, nên không giao.',
}

export function notMovedLabel(reason: string): string {
  return Object.prototype.hasOwnProperty.call(NOT_MOVED_LABEL, reason) ? NOT_MOVED_LABEL[reason] : 'Việc chưa giao được, lý do chưa rõ.'
}

export const ORPHAN_REASON_LABEL: Record<OrphanReason, string> = {
  assignee_inactive: 'Người phụ trách đã rời HTX',
  no_acceptor: 'Chưa ai có thể nghiệm thu',
}

export const STATUS_LABEL: Record<TaskStatus, string> = { open: 'Chưa làm', in_progress: 'Đang làm', done: 'Đã xong' }

/** An unknown source (a newer agent action) still shows something readable. */
export const sourceLabel = (kind: string): string => SOURCE_LABEL[kind] ?? 'Công việc'

/** `2026-12-03` as `03/12/2026`; anything else is shown as it came. */
export function formatDueDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso
}

/** Due dates are plain local days, so a string comparison with today's local day is exact. */
export function isOverdue(dueDate: string, status: TaskStatus, today: string): boolean {
  return status !== 'done' && dueDate < today
}
