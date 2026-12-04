// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { AnomalySignal, DayWindow } from './drilldown'

/** WP18-02: a manager opens one verification task for one anomaly hypothesis. The names every layer shares. */
export const VERIFY_TASK_SOURCE_KIND = 'anomaly.verify'
export const VERIFY_TASK_KIND = 'staff.task.verify'
/** The due day is today (Vietnam) or later, at most this many days ahead. */
export const MAX_DUE_DAYS_AHEAD = 60

export const THIN_EVIDENCE_MESSAGE = 'Chưa đủ dữ liệu để mở việc kiểm chứng cho kỳ này.'
export const REQUESTER_ONLY_MESSAGE = 'Việc kiểm chứng chỉ do trưởng HTX gửi, chính người đó duyệt.'
export const ASSIGNEE_ROLE_MESSAGE = 'Người nhận không phải cán bộ đang hoạt động giữ vai trò phụ trách kiểm chứng này.'
export const ALREADY_OPEN_MESSAGE = 'Đã có việc kiểm chứng cho giả thuyết này.'

/** The id of the hypothesis a read returns; with the source kind it is unique per cooperative on `staff_tasks`. */
export const hypothesisIdOf = (signal: AnomalySignal, w: DayWindow): string => `${signal}:${w.from}..${w.to}`

/** Fixed by the server, never from the client: what "done" means for each signal. */
const DONE_WHEN: Record<AnomalySignal, string> = {
  'ticket.void_rate': 'Đã đối chiếu các phiếu hủy trong kỳ với sổ cân tay và ghi lại kết quả xác nhận thao tác người cân.',
  'batch.out_of_band_rate': 'Đã kiểm tra quy trình sao và ghi chú lệch của các mẻ lệch dải trong kỳ, ghi lại kết quả.',
}
export const doneWhenOf = (signal: AnomalySignal): string => DONE_WHEN[signal]

const viDay = (day: string): string => day.split('-').reverse().join('/')
/** The server's action sentence for the signal with the window's days appended. */
export const verifyTitleOf = (actionTitleVi: string, w: DayWindow): string => `${actionTitleVi} (${viDay(w.from)} - ${viDay(w.to)})`

/** Whether `day` (YYYY-MM-DD) is within `[today, today + MAX_DUE_DAYS_AHEAD]`, both given as Vietnam days. */
export function isDueDayAllowed(day: string, today: string): boolean {
  const ms = (d: string) => Date.parse(`${d}T00:00:00Z`)
  return day >= today && ms(day) - ms(today) <= MAX_DUE_DAYS_AHEAD * 86_400_000
}

/** Whether a stored proposal still waits for a decision: `proposed` or `approved`, and a `proposed` one only until its expiry (the store expires it lazily, so the stored status alone is not enough). */
export const isProposalWaiting = (row: { proposalStatus: string; proposalExpiresAt: Date }, now: Date): boolean =>
  row.proposalStatus === 'approved' || (row.proposalStatus === 'proposed' && row.proposalExpiresAt.getTime() > now.getTime())
