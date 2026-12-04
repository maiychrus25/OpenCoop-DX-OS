/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { DELETE as deleteTelegram } from '@/app/api/telegram/link/route'
import { DELETE as deleteZalo } from '@/app/api/zalo/link/route'
import { MESSAGES_KEPT_FOR_HOLD_VI } from '@/application/agent/session/held-messages-notice'

const heldMessageCount = jest.fn()

jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn(async () => ({ userId: 'u1', htxCode: 'TC' })) }))
jest.mock('@/application/telegram/telegram-services', () => ({ telegramLinkService: () => ({ unlink: jest.fn(async () => undefined) }) }))
jest.mock('@/application/zalo/zalo-services', () => ({ zaloCredentials: jest.fn(), zaloLinkService: () => ({ unlink: jest.fn(async () => true) }) }))
jest.mock('@/application/zalo/inbound-availability', () => ({ zaloInboundAvailable: jest.fn() }))
jest.mock('@/infrastructure/db/agent/PostgresChatSessionRepository', () => ({
  PostgresChatSessionRepository: jest.fn(() => ({ countHeldMessagesForUser: (...a: unknown[]) => heldMessageCount(...a) })),
}))

beforeEach(() => jest.clearAllMocks())

describe.each([
  ['telegram', deleteTelegram, { unlinked: true }],
  ['zalo', deleteZalo, { unlinked: true }],
])('DELETE the %s link', (channel, handler, plain) => {
  it('answers exactly as before when no message was kept', async () => {
    heldMessageCount.mockResolvedValue(0)
    expect((await (await handler(new Request('http://x', { method: 'DELETE' }), undefined)).json()).data).toEqual(plain)
    expect(heldMessageCount).toHaveBeenCalledWith(channel, { userId: 'u1' })
  })

  it('adds the plain Vietnamese notice when messages were kept because of a hold, and still unlinks', async () => {
    heldMessageCount.mockResolvedValue(4)
    const res = await handler(new Request('http://x', { method: 'DELETE' }), undefined)
    expect(res.status).toBe(200)
    expect((await res.json()).data).toEqual({ ...plain, notice: MESSAGES_KEPT_FOR_HOLD_VI })
  })

  it('a failing hold lookup never fails the unlink', async () => {
    heldMessageCount.mockRejectedValue(new Error('db down'))
    const res = await handler(new Request('http://x', { method: 'DELETE' }), undefined)
    expect(res.status).toBe(200)
    expect((await res.json()).data).toEqual(plain)
  })
})
