/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { TelegramLinkService } from '@/application/telegram/TelegramLinkService'
import { ZaloLinkService } from '@/application/zalo/ZaloLinkService'
import { MESSAGES_KEPT_FOR_HOLD_VI, MESSAGES_KEPT_FOR_NOW_VI } from '@/application/agent/session/held-messages-notice'

describe('unlinking erases the raw chat messages of the member', () => {
  it('Telegram: the web unlink erases by user id after the link is gone', async () => {
    const order: string[] = []
    const repo = { unlinkUser: jest.fn(async () => (order.push('unlink'), 1)) }
    const sessions = { eraseForUser: jest.fn(async () => (order.push('erase'), { deleted: 4, keptForHold: 0 })) }
    await new TelegramLinkService(repo as never, { healthStatus: jest.fn() } as never, undefined, sessions).unlink('u-1')
    expect(sessions.eraseForUser).toHaveBeenCalledWith('telegram', { userId: 'u-1' })
    expect(order).toEqual(['unlink', 'erase'])
  })

  it('Zalo: the web unlink erases by user id, also when there was nothing linked', async () => {
    const repo = { unlinkUser: jest.fn(async () => 0) }
    const sessions = { eraseForUser: jest.fn(async () => ({ deleted: 0, keptForHold: 0 })) }
    expect(await new ZaloLinkService(repo as never, undefined, sessions).unlink('u-1')).toBe(false)
    expect(sessions.eraseForUser).toHaveBeenCalledWith('zalo', { userId: 'u-1' })
  })

  it('an erasure failure never undoes the unlink', async () => {
    const repo = { unlinkUser: jest.fn(async () => 1) }
    const sessions = { eraseForUser: jest.fn(async () => { throw new Error('db down') }) }
    expect(await new ZaloLinkService(repo as never, undefined, sessions).unlink('u-1')).toBe(true)
  })

  it('Telegram web unlink returns the notice when messages were kept for a hold, or for now when the hold could not be read, else null', async () => {
    const repo = { unlinkUser: jest.fn(async () => 1) }
    const run = (result: unknown) =>
      new TelegramLinkService(repo as never, { healthStatus: jest.fn() } as never, undefined, { eraseForUser: jest.fn(async () => result) } as never).unlink('u-1')
    await expect(run({ deleted: 1, keptForHold: 0 })).resolves.toBeNull()
    await expect(run({ deleted: 1, keptForHold: 2 })).resolves.toBe(MESSAGES_KEPT_FOR_HOLD_VI)
    await expect(run({ deleted: 0, keptForHold: 5, holdCheckFailed: true })).resolves.toBe(MESSAGES_KEPT_FOR_NOW_VI)
  })

  it('Zalo announces kept messages only when something was unlinked', async () => {
    const sessions = { eraseForUser: jest.fn(async () => ({ deleted: 0, keptForHold: 3 })) }
    await expect(new ZaloLinkService({ unlinkUser: jest.fn(async () => 1) } as never, undefined, sessions).unlinkWithNotice('u-1')).resolves.toEqual({ unlinked: true, notice: MESSAGES_KEPT_FOR_HOLD_VI })
    await expect(new ZaloLinkService({ unlinkUser: jest.fn(async () => 0) } as never, undefined, sessions).unlinkWithNotice('u-1')).resolves.toEqual({ unlinked: false, notice: null })
  })
})
