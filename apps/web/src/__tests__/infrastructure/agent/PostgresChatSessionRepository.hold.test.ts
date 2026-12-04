/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { PostgresChatSessionRepository } from '@/infrastructure/db/agent/PostgresChatSessionRepository'

const queryRaw = jest.fn()
const executeRaw = jest.fn()
const holdFindMany = jest.fn()
const tx = { $queryRaw: (...a: unknown[]) => queryRaw(...a), $executeRaw: (...a: unknown[]) => executeRaw(...a) }
jest.mock('@/infrastructure/db/outbox/emit-event', () => ({ emitEvent: jest.fn().mockResolvedValue(1), emitEvents: jest.fn().mockResolvedValue([1]) }))
jest.mock('@/infrastructure/db/prisma.client', () => ({
  prisma: {
    legalHold: { findMany: (...a: unknown[]) => holdFindMany(...a) },
    $queryRaw: (...a: unknown[]) => queryRaw(...a),
    $executeRaw: (...a: unknown[]) => executeRaw(...a),
    $transaction: (fn: (t: unknown) => unknown) => fn(tx),
  },
}))

const sql = (call: unknown[]) => (call[0] as string[]).join('?').replace(/\s+/g, ' ')
const deleteCall = () => executeRaw.mock.calls.find((c) => sql(c).includes('DELETE FROM platform.chat_messages'))!
const repo = new PostgresChatSessionRepository()

beforeEach(() => {
  jest.clearAllMocks()
  executeRaw.mockResolvedValue(2)
  queryRaw.mockResolvedValue([])
})
afterEach(() => {
  delete process.env.DXOS_DATA_LIFECYCLE
})

describe('eraseForUser and the legal hold', () => {
  it('switch off: the delete statement is the one it always was, and no hold is read', async () => {
    await expect(repo.eraseForUser('telegram', { userId: 'u-1' })).resolves.toBe(2)
    expect(holdFindMany).not.toHaveBeenCalled()
    expect(sql(deleteCall())).not.toContain('htx_code')
  })

  it('switch on, no cooperative held: the same statement', async () => {
    process.env.DXOS_DATA_LIFECYCLE = 'true'
    holdFindMany.mockResolvedValue([])
    await repo.eraseForUser('telegram', { userId: 'u-1' })
    expect(sql(deleteCall())).not.toContain('htx_code')
  })

  it('switch on, a cooperative held: its messages are not in the delete, the others still are', async () => {
    process.env.DXOS_DATA_LIFECYCLE = 'true'
    holdFindMany.mockResolvedValue([{ htx_profile: { htx_code: 'A' } }])
    await expect(repo.eraseForUser('telegram', { userId: 'u-1' })).resolves.toBe(2)
    const call = deleteCall()
    expect(sql(call)).toContain('htx_code <> ALL(')
    expect(call.slice(1)).toContainEqual(['A'])
  })

  it('switch on, the hold lookup fails: nothing is deleted and the error reaches the caller, which logs it and still unlinks', async () => {
    process.env.DXOS_DATA_LIFECYCLE = 'true'
    holdFindMany.mockRejectedValue(new Error('db down'))
    await expect(repo.eraseForUser('telegram', { userId: 'u-1' })).rejects.toThrow('db down')
    expect(executeRaw).not.toHaveBeenCalled()
  })
})

describe('countHeldMessagesForUser', () => {
  it('switch off: 0 without any query', async () => {
    await expect(repo.countHeldMessagesForUser('telegram', { userId: 'u-1' })).resolves.toBe(0)
    expect(holdFindMany).not.toHaveBeenCalled()
    expect(queryRaw).not.toHaveBeenCalled()
  })

  it('switch on, nothing held: 0 without a count query', async () => {
    process.env.DXOS_DATA_LIFECYCLE = 'true'
    holdFindMany.mockResolvedValue([])
    await expect(repo.countHeldMessagesForUser('telegram', { userId: 'u-1' })).resolves.toBe(0)
    expect(queryRaw).not.toHaveBeenCalled()
  })

  it('switch on, a cooperative held: counts the messages kept in it', async () => {
    process.env.DXOS_DATA_LIFECYCLE = 'true'
    holdFindMany.mockResolvedValue([{ htx_profile: { htx_code: 'A' } }])
    queryRaw.mockResolvedValue([{ n: 5 }])
    await expect(repo.countHeldMessagesForUser('telegram', { userId: 'u-1' })).resolves.toBe(5)
  })
})
