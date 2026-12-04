/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { SetHouseholdBankUseCase } from '@/application/ledger/SetHouseholdBankUseCase'
import { PrismaLedgerRepository } from '@/infrastructure/db/ledger/PrismaLedgerRepository'
import { emitNotificationsCreated } from '@/infrastructure/db/outbox/emit-notification-created'

const tx = {
  $queryRaw: jest.fn(),
  $executeRaw: jest.fn(),
  notification: { create: jest.fn() },
}
jest.mock('@/infrastructure/db/prisma.client', () => ({ prisma: { $transaction: (work: (client: typeof tx) => unknown) => work(tx) } }))
jest.mock('@/infrastructure/db/outbox/emit-notification-created', () => ({ emitNotificationsCreated: jest.fn() }))

const save = () => new SetHouseholdBankUseCase(new PrismaLedgerRepository()).execute(
  { userId: 'accountant', htxProfileId: 'htx', role: 'accountant' },
  'household',
  { bank_bin: '970405', bank_account: '426827415673', bank_account_name: 'TEST ACCOUNT' },
)

beforeEach(() => jest.clearAllMocks())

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
  await expect(save()).resolves.toMatchObject({ account_masked: '********5673' })
  expect(tx.notification.create).not.toHaveBeenCalled()
  expect(emitNotificationsCreated).not.toHaveBeenCalled()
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
