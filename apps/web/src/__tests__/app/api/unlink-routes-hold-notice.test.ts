/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { DELETE as deleteTelegram } from '@/app/api/telegram/link/route'
import { DELETE as deleteZalo } from '@/app/api/zalo/link/route'
import { MESSAGES_KEPT_FOR_HOLD_VI } from '@/application/agent/session/held-messages-notice'

const telegramUnlink = jest.fn()
const zaloUnlink = jest.fn()

jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn(async () => ({ userId: 'u1', htxCode: 'TC' })) }))
jest.mock('@/application/telegram/telegram-services', () => ({ telegramLinkService: () => ({ unlink: (...a: unknown[]) => telegramUnlink(...a) }) }))
jest.mock('@/application/zalo/zalo-services', () => ({ zaloCredentials: jest.fn(), zaloLinkService: () => ({ unlinkWithNotice: (...a: unknown[]) => zaloUnlink(...a) }) }))
jest.mock('@/application/zalo/inbound-availability', () => ({ zaloInboundAvailable: jest.fn() }))

const call = (handler: typeof deleteTelegram) => handler(new Request('http://x', { method: 'DELETE' }), undefined)

beforeEach(() => jest.clearAllMocks())

describe('DELETE the Telegram link', () => {
  it('answers exactly as before when no message was kept', async () => {
    telegramUnlink.mockResolvedValue(null)
    expect((await (await call(deleteTelegram)).json()).data).toEqual({ unlinked: true })
  })

  it('adds the notice the unlink returned (messages kept for a hold, or for now)', async () => {
    telegramUnlink.mockResolvedValue(MESSAGES_KEPT_FOR_HOLD_VI)
    expect((await (await call(deleteTelegram)).json()).data).toEqual({ unlinked: true, notice: MESSAGES_KEPT_FOR_HOLD_VI })
  })
})

describe('DELETE the Zalo link', () => {
  it('answers exactly as before when no message was kept', async () => {
    zaloUnlink.mockResolvedValue({ unlinked: true, notice: null })
    expect((await (await call(deleteZalo)).json()).data).toEqual({ unlinked: true })
  })

  it('adds the notice only as the service gave it, and says unlinked false when nothing was linked', async () => {
    zaloUnlink.mockResolvedValue({ unlinked: true, notice: MESSAGES_KEPT_FOR_HOLD_VI })
    expect((await (await call(deleteZalo)).json()).data).toEqual({ unlinked: true, notice: MESSAGES_KEPT_FOR_HOLD_VI })
    zaloUnlink.mockResolvedValue({ unlinked: false, notice: null })
    expect((await (await call(deleteZalo)).json()).data).toEqual({ unlinked: false })
  })
})
