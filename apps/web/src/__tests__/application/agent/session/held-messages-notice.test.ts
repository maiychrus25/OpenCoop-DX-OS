/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { keptNotice, MESSAGES_KEPT_FOR_HOLD_VI, MESSAGES_NOT_ERASED_VI } from '@/application/agent/session/held-messages-notice'

describe('keptNotice', () => {
  it('is the legal hold sentence when messages were kept because of a hold', () => {
    expect(keptNotice({ deleted: 1, keptForHold: 3 })).toBe(MESSAGES_KEPT_FOR_HOLD_VI)
    expect(MESSAGES_KEPT_FOR_HOLD_VI).toMatch(/phong tỏa pháp lý/)
  })

  it('says the plain "not erased, unlink again later" sentence when the erase failed, even with no count', () => {
    expect(keptNotice({ deleted: 0, keptForHold: 6, eraseFailed: true })).toBe(MESSAGES_NOT_ERASED_VI)
    expect(keptNotice({ deleted: 0, keptForHold: 0, eraseFailed: true })).toBe(MESSAGES_NOT_ERASED_VI)
    expect(MESSAGES_NOT_ERASED_VI).toBe('Chưa xóa được tin nhắn của bạn lúc này. Vui lòng thử gỡ liên kết lại sau.')
    expect(MESSAGES_KEPT_FOR_HOLD_VI).toBe('Một phần tin nhắn trò chuyện của bạn chưa được xóa vì dữ liệu đang bị phong tỏa pháp lý.')
  })

  it('is null when nothing was kept, and when there is no result (the erase threw)', () => {
    expect(keptNotice({ deleted: 4, keptForHold: 0 })).toBeNull()
    expect(keptNotice(null)).toBeNull()
    expect(keptNotice(undefined)).toBeNull()
  })
})
