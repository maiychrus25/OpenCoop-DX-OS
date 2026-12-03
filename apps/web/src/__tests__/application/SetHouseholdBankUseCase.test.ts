/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { SetHouseholdBankUseCase } from '@/application/ledger/SetHouseholdBankUseCase'
import { PrismaLedgerRepository } from '@/infrastructure/db/ledger/PrismaLedgerRepository'
import { emitNotificationsCreated } from '@/infrastructure/db/outbox/emit-notification-created'
import { sseEmitter, SSE_EVENTS } from '@/lib/sse-emitter'
import { logger } from '@/lib/logger'

const tx = {
  $queryRaw: jest.fn(),
  $executeRaw: jest.fn(),
  notification: { create: jest.fn() },
}
const htxProfile = { findUnique: jest.fn() }
let committed = false
jest.mock('@/infrastructure/db/prisma.client', () => ({ prisma: { $transaction: async (work: (client: typeof tx) => unknown) => { const out = await work(tx); committed = true; return out }, get htxProfile() { return htxProfile } } }))
jest.mock('@/infrastructure/db/outbox/emit-notification-created', () => ({ emitNotificationsCreated: jest.fn() }))

const NOTICE_TEXT = 'Tài khoản nhận tiền của hộ vừa được thay đổi. Mở ứng dụng để xem chi tiết. Nếu không phải anh/chị yêu cầu, hãy liên hệ HTX ngay.'
const telegram = { activeUserLinkByUser: jest.fn(), enqueue: jest.fn() }
const link = { chatId: '555', htxCode: 'TC', userId: 'owner' }
const emit = jest.spyOn(sseEmitter, 'emit')
const committedAt = { emit: false, enqueue: false }

const save = () => new SetHouseholdBankUseCase(new PrismaLedgerRepository(telegram as never)).execute(
  { userId: 'accountant', htxProfileId: 'htx', role: 'accountant' },
  'household',
  { bank_bin: '970405', bank_account: '426827415673', bank_account_name: 'TEST ACCOUNT' },
)

beforeEach(() => {
  jest.clearAllMocks()
  committed = false
  committedAt.emit = committedAt.enqueue = false
  emit.mockImplementation(() => { committedAt.emit = committed; return true })
  htxProfile.findUnique.mockResolvedValue({ htx_code: 'TC' })
  telegram.activeUserLinkByUser.mockResolvedValue(link)
  telegram.enqueue.mockImplementation(async () => { committedAt.enqueue = committed })
})
const changed = (recipient_id: string | null = 'owner') => {
  tx.$queryRaw.mockResolvedValueOnce([{ account_changed: true, recipient_id }])
  tx.notification.create.mockResolvedValueOnce({ id: 'notice', type: 'SYSTEM' })
}

it('writes a private masked notice and emits its ID and type in the transaction', async () => {
  tx.$queryRaw.mockResolvedValueOnce([{ account_changed: true, recipient_id: 'owner' }])
  const notice = { id: 'notice', type: 'SYSTEM' }
  tx.notification.create.mockResolvedValueOnce(notice)
  await save()
  expect(tx.notification.create).toHaveBeenCalledWith({
    data: expect.objectContaining({
      recipient_id: 'owner', household_id: 'household', htx_profile_id: 'htx',
      body: expect.stringContaining('Agribank ****5673'),
    }),
    select: { id: true, type: true },
  })
  expect(emitNotificationsCreated).toHaveBeenCalledWith(tx, { htxProfileId: 'htx' }, [notice])
  expect(JSON.stringify(tx.notification.create.mock.calls)).not.toContain('426827415673')
})

it.each([
  { account_changed: true, recipient_id: null },
  { account_changed: false, recipient_id: 'owner' },
])('skips dispatch with recipient $recipient_id and changed=$account_changed', async (household) => {
  tx.$queryRaw.mockResolvedValueOnce([household])
  const answer = await save()
  expect(answer).toMatchObject({ account_masked: '********5673', notice_channels: [], notice_skipped: household.recipient_id ? 'unchanged' : 'no_recipient' })
  expect(tx.notification.create).not.toHaveBeenCalled()
  expect(emitNotificationsCreated).not.toHaveBeenCalled()
  expect(emit).not.toHaveBeenCalled()
  expect(telegram.enqueue).not.toHaveBeenCalled()
})

it('compares both the bank and the account number when deciding whether to notify', async () => {
  tx.$queryRaw.mockResolvedValueOnce([{ account_changed: false, recipient_id: 'owner' }])
  await save()
  const [strings] = tx.$queryRaw.mock.calls[0] as [string[]]
  const sql = strings.join('?').replace(/\s+/g, ' ')
  expect(sql).toContain('h.bank_bin IS DISTINCT FROM ?')
  expect(sql).toContain('h.bank_account IS DISTINCT FROM ?')
  expect(sql).toMatch(/\(h\.bank_bin IS DISTINCT FROM \? OR h\.bank_account IS DISTINCT FROM \?\) AS account_changed/)
})

describe('channels of the bank change notice', () => {
  it('a linked Telegram account gets the fixed text without bank data, after the live bell event', async () => {
    changed()
    await expect(save()).resolves.toMatchObject({ notice_channels: ['in_app', 'telegram'], notice_skipped: null })
    expect(emit).toHaveBeenCalledTimes(1)
    expect(emit).toHaveBeenCalledWith(SSE_EVENTS.NEW_NOTIFICATION, { userId: 'owner' })
    expect(telegram.activeUserLinkByUser).toHaveBeenCalledWith('owner')
    expect(telegram.enqueue).toHaveBeenCalledTimes(1)
    expect(telegram.enqueue).toHaveBeenCalledWith([{ htxCode: 'TC', chatId: '555', op: 'send', text: NOTICE_TEXT, purpose: 'report' }])
    const text = telegram.enqueue.mock.calls[0][0][0].text as string
    expect(text).not.toMatch(/\d/)
    expect(text).not.toContain('Agribank')
  })

  it('a failing live event does not fail the stored save, and the Telegram step still runs', async () => {
    changed()
    emit.mockImplementationOnce(() => { throw new Error('listener down') })
    await expect(save()).resolves.toMatchObject({ notice_channels: ['in_app', 'telegram'], notice_skipped: null })
    expect(telegram.enqueue).toHaveBeenCalledTimes(1)
  })

  it('no Telegram link, or a link of another cooperative: only in_app', async () => {
    changed()
    telegram.activeUserLinkByUser.mockResolvedValueOnce(null)
    await expect(save()).resolves.toMatchObject({ notice_channels: ['in_app'], notice_skipped: null })
    changed()
    telegram.activeUserLinkByUser.mockResolvedValueOnce({ ...link, htxCode: 'OTHER' })
    await expect(save()).resolves.toMatchObject({ notice_channels: ['in_app'] })
    expect(telegram.enqueue).not.toHaveBeenCalled()
    expect(emit).toHaveBeenCalledTimes(2)
  })

  it('a Telegram failure does not fail the save and logs only the user id', async () => {
    changed()
    telegram.enqueue.mockRejectedValueOnce(new Error('insert failed for 426827415673 Agribank'))
    const log = jest.spyOn(logger, 'error').mockImplementation(() => {})
    try {
      await expect(save()).resolves.toMatchObject({ notice_channels: ['in_app'], notice_skipped: null })
      expect(log).toHaveBeenCalledTimes(1)
      const logged = JSON.stringify(log.mock.calls)
      expect(logged).toContain('owner')
      expect(logged).not.toContain('426827415673')
      expect(logged).not.toContain('Agribank')
    } finally {
      log.mockRestore()
    }
  })

  it('no recipient: nothing is sent and the answer says why', async () => {
    tx.$queryRaw.mockResolvedValueOnce([{ account_changed: true, recipient_id: null }])
    await expect(save()).resolves.toMatchObject({ notice_channels: [], notice_skipped: 'no_recipient' })
    expect(emit).not.toHaveBeenCalled()
    expect(telegram.activeUserLinkByUser).not.toHaveBeenCalled()
  })

  it('the bell event and the Telegram message come after the commit', async () => {
    changed()
    await save()
    expect(committedAt.emit).toBe(true)
    expect(committedAt.enqueue).toBe(true)
  })
})
