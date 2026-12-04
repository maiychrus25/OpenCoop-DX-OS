// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { CareTicket, CareTopic, ClockState, ClockView, DataStatus, TopicFilter } from './types'

export const TOPIC_ORDER: readonly TopicFilter[] = ['complaint', 'health', 'needs_human', 'timeout', 'guard_refused', 'send_failed', 'staff_takeover', 'none']

export const TOPIC_LABEL: Record<TopicFilter, string> = {
  complaint: 'Khiếu nại',
  health: 'Sức khoẻ',
  needs_human: 'Cần người hỗ trợ',
  timeout: 'Chờ quá lâu',
  guard_refused: 'AI từ chối trả lời',
  send_failed: 'Gửi tin lỗi',
  staff_takeover: 'Cán bộ tiếp nhận',
  none: 'Chưa có chủ đề',
}

export const CLOCK_LABEL: Record<ClockState, string> = {
  on_track: 'Trong hạn',
  warning: 'Sắp quá hạn',
  breached: 'Quá hạn',
  met: 'Đạt',
  paused: 'Đang tạm dừng',
  not_applicable: 'Không áp dụng',
}

export const DATA_STATUS_LABEL: Record<DataStatus, string> = {
  real: 'Số thật',
  synthetic: 'Dữ liệu mẫu',
  insufficient_evidence: 'Chưa đủ dữ liệu',
}

/** The closed lists of the contract (docs/api-contract.md): no free text is accepted, so the screen offers only these. */
export const PAUSE_REASONS: readonly [string, string][] = [
  ['waiting_customer', 'Đang chờ khách trả lời'],
  ['waiting_third_party', 'Đang chờ bên thứ ba'],
  ['waiting_internal', 'Đang chờ nội bộ HTX'],
  ['other', 'Lý do khác'],
]

export const REOPEN_REASONS: readonly [string, string][] = [
  ['not_resolved', 'Chưa giải quyết xong'],
  ['customer_returned', 'Khách quay lại hỏi tiếp'],
  ['closed_by_mistake', 'Đóng nhầm'],
  ['other', 'Lý do khác'],
]

const REFUSAL_TEXT: Record<string, string> = {
  REASON_CODE_REQUIRED: 'Cần chọn một lý do trong danh sách.',
  TICKET_TRANSITION: 'Phiếu không còn ở trạng thái này. Danh sách đã được tải lại.',
  TICKET_ALREADY_OPEN: 'Hội thoại này đang có một phiếu khác còn mở.',
  care_session_not_yours: 'Phiên đang do cán bộ khác phụ trách.',
}
const REFUSAL_FALLBACK = 'Không thực hiện được. Vui lòng thử lại.'

/** The plain sentence for a refusal code; a code the screen does not know gets the fallback sentence. */
export function refusalMessage(code: unknown): string {
  return (typeof code === 'string' && REFUSAL_TEXT[code]) || REFUSAL_FALLBACK
}

export interface QueueFilter {
  status: 'open' | 'closed'
  sla: '' | 'warning' | 'breached'
  topic: '' | TopicFilter
  mine: boolean
}

export const EMPTY_FILTER: QueueFilter = { status: 'open', sla: '', topic: '', mine: false }

/** A clock filter forces the open status, as the API does, so the request says so itself. Empty filters are left out. */
export function buildTicketsUrl(filter: QueueFilter, cursor?: string | null): string {
  const params = new URLSearchParams({ status: filter.sla ? 'open' : filter.status })
  if (filter.sla) params.set('sla', filter.sla)
  if (filter.topic) params.set('topic', filter.topic)
  if (filter.mine) params.set('owner', 'me')
  if (cursor) params.set('cursor', cursor)
  return `/api/care/tickets?${params.toString()}`
}

/** Exported so a test can read the zone option: without `timeZone` the formatter would follow the machine zone. */
export const VN_DATE_TIME_OPTIONS: Intl.DateTimeFormatOptions = {
  timeZone: 'Asia/Ho_Chi_Minh',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
}
export const VN_DATE_TIME = new Intl.DateTimeFormat('vi-VN', VN_DATE_TIME_OPTIONS)

/** Day and time in Vietnam time, whatever the browser's zone. Empty for a value that is not a date. */
export function formatVnDateTime(iso: string): string {
  const time = new Date(iso)
  return Number.isNaN(time.getTime()) ? '' : VN_DATE_TIME.format(time)
}

export function clockText(clock: ClockView): string {
  return `đã dùng ${clock.elapsedMinutes} / ${clock.targetMinutes} phút làm việc`
}

export function ownerText(ticket: CareTicket, isManager: boolean): string {
  if (ticket.ownerUserId === null) return 'Chưa có người phụ trách'
  if (ticket.ownerName) return `Phụ trách: ${ticket.ownerName}`
  return isManager ? 'Chưa tra được tên' : 'Có người phụ trách'
}

export function satisfactionText(score: number | null): string {
  return score === null ? 'Chưa có đánh giá' : `Đánh giá: ${score} / 5`
}

export function topicText(topic: CareTopic | null): string {
  return TOPIC_LABEL[topic ?? 'none']
}

export function dataStatusText(status: DataStatus | null): string {
  return DATA_STATUS_LABEL[status ?? 'insufficient_evidence']
}

export interface ActionRights {
  pause: boolean
  resume: boolean
  reopen: boolean
}

/** The server stays the judge; the screen offers only what it allows: an officer on their own tickets, a manager on all of them. */
export function actionRights(ticket: CareTicket, viewer: { id: string; isManager: boolean }): ActionRights {
  const allowed = viewer.isManager || (ticket.ownerUserId !== null && ticket.ownerUserId === viewer.id)
  return {
    pause: allowed && ticket.status === 'open' && ticket.pausedAt === null,
    resume: allowed && ticket.status === 'open' && ticket.pausedAt !== null,
    reopen: allowed && ticket.status === 'closed' && ticket.closeKind === 'resolved',
  }
}
