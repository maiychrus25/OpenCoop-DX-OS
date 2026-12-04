/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { CareEntry, CSAT_THANKS_TEXT } from '@/application/care/CareEntry'
import type { ChatSession } from '@/domain/agent/chat-session'

function entryWith(opts: { live?: boolean; recorded?: string | null; recordCsat?: boolean }) {
  const recordCsat = jest.fn(async (..._a: unknown[]) => opts.recorded ?? null)
  const sessions = {
    openCareSession: jest.fn(),
    findLiveCareSession: jest.fn(async () => (opts.live ? ({ id: 's1', htxCode: 'TC', channel: 'telegram', externalUserId: '555', status: 'open' } as unknown as ChatSession) : null)),
    findLastCareSession: jest.fn(async () => null),
    recordCustomerMessage: jest.fn(),
    close: jest.fn(),
  }
  const enqueueReply = jest.fn(async () => 'r1')
  const entry = new CareEntry({
    profileOf: async () => ({ name: 'HTX TC', phone: null }),
    enabled: async () => true,
    sessions: sessions as never,
    enqueueReply,
    optOutCustomer: jest.fn(),
    ...(opts.recordCsat === false ? {} : { recordCsat }),
  })
  return { entry, recordCsat, sessions, enqueueReply }
}

describe('CareEntry satisfaction score', () => {
  it('a bare digit with a pending ask records the score and thanks the customer', async () => {
    const { entry, recordCsat } = entryWith({ recorded: 'TC' })
    expect(await entry.route('telegram', '555', ' 5 ')).toEqual({ handled: true, htxCode: 'TC', reply: CSAT_THANKS_TEXT })
    expect(recordCsat).toHaveBeenCalledWith('telegram', '555', 5)
  })

  it('a digit with no ask pending is not handled, as before', async () => {
    const { entry, recordCsat } = entryWith({ recorded: null })
    expect(await entry.route('telegram', '555', '3')).toEqual({ handled: false })
    expect(recordCsat).toHaveBeenCalledTimes(1)
  })

  it('a digit from a customer with a live session goes into the session and is never a score', async () => {
    const { entry, recordCsat, sessions, enqueueReply } = entryWith({ live: true, recorded: 'TC' })
    expect(await entry.route('telegram', '555', '4')).toEqual({ handled: true })
    expect(recordCsat).not.toHaveBeenCalled()
    expect(sessions.recordCustomerMessage).toHaveBeenCalledTimes(1)
    expect(enqueueReply).toHaveBeenCalledTimes(1)
  })

  it('other text, and 0, 6 or 12, never reach the score path', async () => {
    const { entry, recordCsat } = entryWith({ recorded: 'TC' })
    for (const text of ['0', '6', '12', 'năm', '5 sao']) expect(await entry.route('telegram', '555', text)).toEqual({ handled: false })
    expect(recordCsat).not.toHaveBeenCalled()
  })

  it('without the dependency (switch off) a digit is not handled', async () => {
    const { entry } = entryWith({ recordCsat: false })
    expect(await entry.route('telegram', '555', '5')).toEqual({ handled: false })
  })

  it('a failing record is not handled and does not throw', async () => {
    const { entry, recordCsat } = entryWith({})
    recordCsat.mockRejectedValueOnce(new Error('db down'))
    expect(await entry.route('telegram', '555', '5')).toEqual({ handled: false })
  })
})
