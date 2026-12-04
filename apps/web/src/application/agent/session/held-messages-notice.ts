// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { ChatSessionChannel } from '@/domain/agent/chat-session'
import { logger } from '@/lib/logger'
import type { ChatSessionService } from './ChatSessionService'

export const MESSAGES_KEPT_FOR_HOLD_VI = 'Một phần tin nhắn trò chuyện của bạn chưa được xóa vì dữ liệu đang bị phong tỏa pháp lý.'

/**
 * After an unlink: the sentence for the person when some of their messages were kept because of a legal hold, else null. It never throws:
 * the unlink is already done and must not fail because a notice could not be worked out.
 */
export async function keptForHoldNotice(
  sessions: Partial<Pick<ChatSessionService, 'heldMessageCount'>> | undefined,
  channel: ChatSessionChannel,
  who: { externalUserId?: string; userId?: string },
): Promise<string | null> {
  try {
    const kept = (await sessions?.heldMessageCount?.(channel, who)) ?? 0
    return kept > 0 ? MESSAGES_KEPT_FOR_HOLD_VI : null
  } catch (err) {
    logger.error('Chat messages: could not count the messages kept for a legal hold', { err })
    return null
  }
}
