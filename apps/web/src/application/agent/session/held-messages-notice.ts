// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { EraseResult } from '@/domain/agent/ports/ChatSessionRepository'

export const MESSAGES_KEPT_FOR_HOLD_VI = 'Một phần tin nhắn trò chuyện của bạn chưa được xóa vì dữ liệu đang bị phong tỏa pháp lý.'
export const MESSAGES_KEPT_FOR_NOW_VI =
  'Tin nhắn trò chuyện của bạn chưa được xóa lúc này vì hệ thống chưa kiểm tra được phong tỏa pháp lý; tin nhắn được giữ lại cho đến khi kiểm tra xong.'

/**
 * After an unlink, built from what the erase itself reported: the sentence for the person when messages were kept because of a legal hold,
 * or kept for now because the hold could not be read; null when nothing was kept (or the result is absent, e.g. the erase threw).
 */
export function keptNotice(result: EraseResult | null | undefined): string | null {
  if (!result || typeof result !== 'object') return null
  if (result.holdCheckFailed) return MESSAGES_KEPT_FOR_NOW_VI
  return result.keptForHold > 0 ? MESSAGES_KEPT_FOR_HOLD_VI : null
}
