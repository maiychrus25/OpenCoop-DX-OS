// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { CONTENT_MAX, TAG_MAX, TAGS_MAX, type TriageState } from '@/domain/notes/quick-note-rules'
import type { TaskPriority } from '@/domain/notes/note-to-task'

export { CONTENT_MAX, TAG_MAX, TAGS_MAX }
export const PAGE_SIZE = 50

export const STATE_LABEL: Record<TriageState, string> = {
  inbox: 'Mới ghi',
  triaged: 'Đã xem',
  waiting: 'Đang chờ',
  converted: 'Đã thành việc',
  archived: 'Lưu trữ',
}

/** The states a person sets by hand from the card (archive has its own button, converted is set by the system). */
export const SETTABLE_STATES = ['inbox', 'triaged', 'waiting'] as const

export const EMPTY_LINE: Record<'all' | TriageState, string> = {
  all: 'Chưa có ghi chú nào. Ghi lại việc cần nhớ ở ô phía trên.',
  inbox: 'Không có ghi chú mới ghi.',
  triaged: 'Không có ghi chú đã xem.',
  waiting: 'Không có ghi chú đang chờ.',
  converted: 'Chưa có ghi chú nào đã thành việc.',
  archived: 'Chưa có ghi chú nào được lưu trữ.',
}

/** Priority words for the to-task form; the tasks screen has no wording of its own yet. */
export const PRIORITY_LABEL: Record<TaskPriority, string> = {
  must: 'Phải làm',
  should: 'Nên làm',
  could: 'Có thể làm',
  wont: 'Chưa làm đợt này',
}

export const NOTE_TO_TASK_PRIORITIES: readonly TaskPriority[] = ['must', 'should', 'could', 'wont']

const FALLBACK = 'Không thực hiện được. Vui lòng thử lại sau.'

/** Plain sentence for each refusal code of the notes API; an unknown code gets the fallback. */
const REFUSAL: Record<string, string> = {
  VALIDATION_ERROR: 'Nội dung chưa hợp lệ. Vui lòng kiểm tra độ dài ghi chú và nhãn.',
  NOT_FOUND: 'Không tìm thấy ghi chú. Danh sách đã được tải lại.',
  FORBIDDEN: 'Bạn không có quyền thực hiện thao tác này.',
  NOTE_CONVERTED: 'Ghi chú đã chuyển thành việc, không đổi trạng thái được.',
  NOTE_ARCHIVED: 'Ghi chú đã lưu trữ, không chuyển thành việc được.',
  NOTE_STATE_NOT_SETTABLE: 'Trạng thái này do hệ thống đặt, không chọn được.',
  NOTE_TO_TASK_IN_PROGRESS: 'Việc đang được tạo, vui lòng thử lại sau ít phút.',
  NOTE_TO_TASK_REFUSED: 'Chưa chuyển được ghi chú thành việc. Vui lòng thử lại.',
}

/** A 400 from "Chuyển thành việc": the task's own fields, and the day may have passed while the dialog stayed open. */
export const TO_TASK_VALIDATION = 'Tên việc, hạn làm hoặc "Xong khi" chưa hợp lệ. Hạn làm không được trước hôm nay theo giờ Việt Nam; vui lòng kiểm tra lại.'

export async function refusalMessage(response: Response): Promise<string> {
  const json = await response.json().catch(() => null)
  const code = json?.error?.code
  return (typeof code === 'string' && REFUSAL[code]) || FALLBACK
}

export const isContentValid = (text: string): boolean => text.trim().length >= 1 && Array.from(text.trim()).length <= CONTENT_MAX

export const isTagValid = (tag: string): boolean => {
  const length = Array.from(tag.trim()).length
  return length >= 1 && length <= TAG_MAX
}

/** The zone is named in the formatter, so a browser-zone reading can never reach the card. */
export const VIETNAM_TIME_FORMAT = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

/** When a note last changed, in Vietnam time (never the browser's zone). */
export const changedAt = (iso: string): string => VIETNAM_TIME_FORMAT.format(new Date(iso))

/**
 * The 400 sentence of "Chuyển thành việc". VALIDATION_ERROR is the dialog's own sentence; a policy block carries its own Vietnamese reason;
 * the database's answer is English text, so it is not shown. Any other code gets the refusal sentence.
 */
export async function toTaskBadRequestMessage(response: Response): Promise<string> {
  const json = await response.json().catch(() => null)
  const error = json?.error ?? {}
  if (error.code === 'VALIDATION_ERROR') return TO_TASK_VALIDATION
  if (error.code !== 'DATABASE_ERROR' && typeof error.message === 'string' && error.message.trim()) return error.message
  return (typeof error.code === 'string' && REFUSAL[error.code]) || FALLBACK
}
