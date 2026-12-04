// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { RunStatus, TriageReasonCode } from '@/domain/workflow-core/run-view'
import type { WorkflowCoreOp } from '@/domain/workflow-core/ops'

export const STATUS_LABEL: Record<RunStatus, string> = {
  running: 'Đang chạy',
  done: 'Hoàn tất',
  skipped: 'Không cần chạy',
  limited: 'Tạm hoãn (vượt hạn mức)',
  failed: 'Lỗi',
  dead_letter: 'Đã bỏ cuộc',
  dismissed: 'Đã bỏ qua',
}

/** A glyph next to the text, never the only signal of a status. */
export const STATUS_GLYPH: Record<RunStatus, string> = {
  running: '↻',
  done: '✓',
  skipped: '–',
  limited: '⏸',
  failed: '!',
  dead_letter: '✕',
  dismissed: '⊘',
}

export const OP_LABEL: Record<WorkflowCoreOp, string> = {
  'care.nudge_staff': 'Nhắc cán bộ trả lời',
  'care.feedback_request': 'Hỏi đánh giá của khách',
  'care.handoff_notify': 'Báo chuyển hội thoại cho cán bộ',
  'care.daily_digest': 'Bản tóm tắt cuối ngày',
  'care.demand_signals': 'Tín hiệu nhu cầu tuần',
}

export const TRIAGE_REASON_LABEL: Record<TriageReasonCode, string> = {
  fixed_upstream: 'Đã sửa ở nguồn',
  not_needed: 'Không cần chạy lại',
  duplicate: 'Trùng với lượt khác',
  other: 'Lý do khác',
}

export const RETRY_OFF_SENTENCE = 'Thử lại tự động đang tắt. Bạn vẫn có thể bỏ qua lượt này.'
export const NOT_TRIAGEABLE_SENTENCE = 'Lượt chạy này đã đổi trạng thái. Trang vừa được tải lại.'
export const TRIAGE_FAILED_SENTENCE = 'Không thể xử lý lượt chạy này. Vui lòng thử lại.'
export const RUN_GONE_SENTENCE = 'Lượt chạy này không còn tồn tại. Trang vừa được tải lại.'
export const TRIAGE_DONE_SENTENCE = 'Đã ghi nhận xử lý. Trang vừa được tải lại.'
export const TRACE_NOT_FOUND_SENTENCE = 'Không tìm thấy lượt chạy nào của mã này.'
export const INVALID_LIST_SENTENCE = 'Bộ lọc hoặc trang không hợp lệ. Hãy bỏ bộ lọc rồi thử lại.'
export const DRAFT_ONLY_SENTENCE =
  'Trình soạn workflow chỉ là bản nháp: lưu trên trình duyệt này, không chạy trên hệ thống. Trang này không nhập, đăng hay kích hoạt workflow nào.'

export function opLabel(op: string): string {
  return (OP_LABEL as Record<string, string>)[op] ?? op
}

/** Vietnam time (UTC+7) for a stored instant; an em dash when the instant is missing. */
export function formatVietnamTime(iso: string | null): string {
  if (iso === null) return '—'
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso))
}
