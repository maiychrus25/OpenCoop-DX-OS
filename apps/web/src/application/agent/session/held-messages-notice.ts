// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { EraseResult } from '@/domain/agent/ports/ChatSessionRepository'

export const MESSAGES_KEPT_FOR_HOLD_VI = 'Một phần tin nhắn trò chuyện của bạn chưa được xóa vì dữ liệu đang bị phong tỏa pháp lý.'
// The erase transaction failed (the hold could not be read, or any other statement failed) and nothing was erased. Nothing retries it by
// itself; unlinking again runs the erase again on every surface (Telegram /stop, DELETE /api/telegram/link, DELETE /api/zalo/link).
export const MESSAGES_NOT_ERASED_VI = 'Chưa xóa được tin nhắn của bạn lúc này. Vui lòng thử gỡ liên kết lại sau.'

/**
 * After an unlink, built from what the erase itself reported: the sentence for the person when messages were kept because of a legal hold,
 * or not erased because the erase failed (fail closed); null when nothing was kept (or the result is absent, e.g. the erase threw).
 */
export function keptNotice(result: EraseResult | null | undefined): string | null {
  if (!result || typeof result !== 'object') return null
  if (result.eraseFailed) return MESSAGES_NOT_ERASED_VI
  return result.keptForHold > 0 ? MESSAGES_KEPT_FOR_HOLD_VI : null
}
