// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { BlockKey, HubAction } from '@/domain/action-hub/action-hub'

/** The text of each action code of the read. The two wait codes are shown as waiting, never as a link. */
export const ACTION_LABEL: Record<HubAction, string> = {
  start_task: 'Bắt đầu',
  submit_task: 'Gửi nghiệm thu',
  complete_task: 'Đánh dấu xong',
  accept_task: 'Nghiệm thu',
  decide_proposal: 'Xem và quyết định',
  open_conversation: 'Mở hội thoại',
  open_record: 'Xem hồ sơ',
  wait_for_acceptance: 'Đang chờ nghiệm thu',
  wait_for_approval: 'Đang chờ người thứ hai duyệt',
}

export const WAIT_ACTIONS: ReadonlySet<HubAction> = new Set<HubAction>(['wait_for_acceptance', 'wait_for_approval'])

export const BLOCK_TITLE: Record<BlockKey, string> = {
  tasks_mine: 'Việc của tôi',
  tasks_to_accept: 'Việc chờ tôi nghiệm thu',
  proposals_to_decide: 'Đề xuất chờ quyết định',
  care_at_risk: 'Phiếu chăm sóc khách cần xử lý',
  board_alerts: 'Cảnh báo bảng điều hành',
}

/** The full page of a block's kind of item, for a list that was cut; none for the board alerts. */
export function fullPageHref(key: BlockKey, role: string): string | null {
  if (key === 'tasks_mine' || key === 'tasks_to_accept') return `/${role}/tasks`
  if (key === 'proposals_to_decide') return `/${role}/ai`
  if (key === 'care_at_risk') return `/${role}/conversations`
  return null
}

export const LOAD_FAILED = 'Chưa tải được việc cần làm trước. Vui lòng thử lại.'
export const FORBIDDEN = 'Vai trò này không có danh sách việc cần làm trước.'
export const BLOCK_LOAD_FAILED = 'Chưa tải được mục này.'
export const BLOCK_RETRY_FAILED = 'Chưa tải lại được mục này. Vui lòng thử lại sau.'

/** Where the list of the top three is read: a label without a count, since the list holds one to three items. */
export const TOP_LABEL = 'Danh sách việc ưu tiên'

export const KIND_LABEL: Record<'leading' | 'lagging', string> = { leading: 'Chỉ số dẫn dắt', lagging: 'Chỉ số kết quả' }
