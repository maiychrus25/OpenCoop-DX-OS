/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { keptForHoldNotice, MESSAGES_KEPT_FOR_HOLD_VI } from '@/application/agent/session/held-messages-notice'

describe('keptForHoldNotice', () => {
  it('is a plain Vietnamese sentence when messages were kept because of a hold', async () => {
    const sessions = { heldMessageCount: jest.fn().mockResolvedValue(3) }
    await expect(keptForHoldNotice(sessions, 'telegram', { userId: 'u-1' })).resolves.toBe(MESSAGES_KEPT_FOR_HOLD_VI)
    expect(MESSAGES_KEPT_FOR_HOLD_VI).toMatch(/phong tỏa pháp lý/)
  })

  it('is null when nothing was kept, when the service cannot say, and when the lookup fails (the unlink is never blocked)', async () => {
    await expect(keptForHoldNotice({ heldMessageCount: jest.fn().mockResolvedValue(0) }, 'zalo', { userId: 'u-1' })).resolves.toBeNull()
    await expect(keptForHoldNotice({}, 'zalo', { userId: 'u-1' })).resolves.toBeNull()
    await expect(keptForHoldNotice(undefined, 'zalo', { userId: 'u-1' })).resolves.toBeNull()
    await expect(keptForHoldNotice({ heldMessageCount: jest.fn().mockRejectedValue(new Error('db down')) }, 'zalo', { userId: 'u-1' })).resolves.toBeNull()
  })
})
