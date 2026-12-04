/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { keptNotice, MESSAGES_KEPT_FOR_HOLD_VI, MESSAGES_KEPT_FOR_NOW_VI } from '@/application/agent/session/held-messages-notice'

describe('keptNotice', () => {
  it('is the legal hold sentence when messages were kept because of a hold', () => {
    expect(keptNotice({ deleted: 1, keptForHold: 3 })).toBe(MESSAGES_KEPT_FOR_HOLD_VI)
    expect(MESSAGES_KEPT_FOR_HOLD_VI).toMatch(/phong tỏa pháp lý/)
  })

  it('says "kept for now" when the hold could not be read, even with no count', () => {
    expect(keptNotice({ deleted: 0, keptForHold: 6, holdCheckFailed: true })).toBe(MESSAGES_KEPT_FOR_NOW_VI)
    expect(keptNotice({ deleted: 0, keptForHold: 0, holdCheckFailed: true })).toBe(MESSAGES_KEPT_FOR_NOW_VI)
    expect(MESSAGES_KEPT_FOR_NOW_VI).toMatch(/chưa được xóa lúc này/)
  })

  it('is null when nothing was kept, and when there is no result (the erase threw)', () => {
    expect(keptNotice({ deleted: 4, keptForHold: 0 })).toBeNull()
    expect(keptNotice(null)).toBeNull()
    expect(keptNotice(undefined)).toBeNull()
  })
})
