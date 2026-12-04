/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { PostgresChatSessionRepository } from '@/infrastructure/db/agent/PostgresChatSessionRepository'
import { PostgresCareRequestRepository } from '@/infrastructure/db/agent/PostgresCareRequestRepository'
import { redactProofsOfCustomer } from '@/infrastructure/db/care/care-ticket-sql'

const log: string[] = []
const queryRaw = jest.fn()
const executeRaw = jest.fn()
const tx = {
  $queryRaw: (...a: unknown[]) => (log.push(text(a)), queryRaw(...a)),
  $executeRaw: (...a: unknown[]) => (log.push(text(a)), executeRaw(...a)),
}
jest.mock('@/infrastructure/db/outbox/emit-event', () => ({ emitEvent: jest.fn().mockResolvedValue(1), emitEvents: jest.fn().mockResolvedValue([1]) }))
jest.mock('@/infrastructure/db/prisma.client', () => ({
  prisma: {
    $queryRaw: (...a: unknown[]) => (log.push(`[outside] ${text(a)}`), queryRaw(...a)),
    $executeRaw: (...a: unknown[]) => (log.push(`[outside] ${text(a)}`), executeRaw(...a)),
    $transaction: (fn: (t: unknown) => unknown) => fn(tx),
  },
}))

/** A call's SQL text with nested Prisma.sql fragments expanded in place. */
type Frag = { strings: readonly string[]; values: readonly unknown[] }
const isFrag = (v: unknown): v is Frag => typeof v === 'object' && v !== null && Array.isArray((v as Frag).strings) && Array.isArray((v as Frag).values)
function flat(strings: readonly string[], values: readonly unknown[]): string {
  return strings.map((part, i) => part + (i < values.length ? (isFrag(values[i]) ? flat((values[i] as Frag).strings, (values[i] as Frag).values) : '?') : '')).join('').replace(/\s+/g, ' ').trim()
}
function text(call: unknown[]): string {
  return isFrag(call[0]) ? flat((call[0] as Frag).strings, (call[0] as Frag).values) : flat(call[0] as string[], call.slice(1))
}
const stmt = (needle: string) => log.find((s) => s.includes(needle))

const repo = new PostgresChatSessionRepository()

beforeEach(() => {
  jest.clearAllMocks()
  log.length = 0
  executeRaw.mockResolvedValue(2)
  queryRaw.mockImplementation(async (...a: unknown[]) => {
    const t = text(a)
    if (t.includes('SELECT DISTINCT htx_code')) return [{ htx_code: 'B' }, { htx_code: 'A' }]
    if (t.includes('count(*)')) return [{ n: 3 }]
    if (t.includes('to_regclass')) return [{ ok: true }]
    return []
  })
})
afterEach(() => {
  delete process.env.DXOS_DATA_LIFECYCLE
})

describe('eraseForUser', () => {
  it('switch off: the delete is the one it always was, no lock, no hold in any statement, and nothing is "kept"', async () => {
    await expect(repo.eraseForUser('telegram', { userId: 'u-1' })).resolves.toEqual({ deleted: 2, keptForHold: 0 })
    expect(log.join('\n')).not.toMatch(/legal_holds|FOR SHARE|htx_profiles/)
    expect(stmt('DELETE FROM platform.chat_messages')).toBe(
      'DELETE FROM platform.chat_messages WHERE session_id IN ( SELECT id FROM platform.chat_sessions WHERE channel = ? AND (external_user_id = ? OR linked_user_id = ?) )',
    )
  })

  describe('switch on', () => {
    beforeEach(() => {
      process.env.DXOS_DATA_LIFECYCLE = 'true'
    })

    it('locks the cooperatives of the person first, then one DELETE that carries the hold condition, then counts what stayed', async () => {
      await expect(repo.eraseForUser('telegram', { userId: 'u-1' })).resolves.toEqual({ deleted: 2, keptForHold: 3 })
      const lock = log.findIndex((s) => s.includes('FOR SHARE'))
      const del = log.findIndex((s) => s.includes('DELETE FROM platform.chat_messages'))
      const count = log.findIndex((s) => s.includes('count(*)'))
      expect(lock).toBeGreaterThan(-1)
      expect(lock).toBeLessThan(del)
      expect(del).toBeLessThan(count)
      expect(log[lock]).toContain('ORDER BY id FOR SHARE')
      expect(log[del]).toContain('NOT EXISTS')
      expect(log[del]).toContain('core.legal_holds')
      expect(log[del]).toContain('p.htx_code = platform.chat_messages.htx_code')
      expect(log.some((s) => s.startsWith('[outside]') && s.includes('DELETE'))).toBe(false)
    })

    it('a failure (lock, hold condition or anything else) rolls back: nothing erased, every message of the person counts as kept, the caller is told', async () => {
      executeRaw.mockRejectedValue(new Error('db down'))
      const result = await repo.eraseForUser('telegram', { userId: 'u-1' })
      expect(result).toEqual({ deleted: 0, keptForHold: 3, holdCheckFailed: true })
    })

    it('a failure and no count either: still reported as not erased', async () => {
      executeRaw.mockRejectedValue(new Error('db down'))
      queryRaw.mockImplementation(async (...a: unknown[]) => {
        const t = text(a)
        if (t.includes('SELECT DISTINCT htx_code')) return [{ htx_code: 'A' }]
        if (t.includes('count(*)')) throw new Error('db down')
        return []
      })
      await expect(repo.eraseForUser('telegram', { userId: 'u-1' })).resolves.toEqual({ deleted: 0, keptForHold: 0, holdCheckFailed: true })
    })
  })

  it('no id at all: nothing happens', async () => {
    await expect(repo.eraseForUser('telegram', {})).resolves.toEqual({ deleted: 0, keptForHold: 0 })
    expect(log).toEqual([])
  })
})

describe('the retention deletes', () => {
  it('chat messages, switch off: the old statement alone', async () => {
    await expect(repo.deleteMessagesOlderThan('TC', new Date())).resolves.toBe(2)
    expect(log).toEqual(['[outside] DELETE FROM platform.chat_messages WHERE htx_code = ? AND created_at < ?'])
  })

  it('chat messages, switch on: lock FOR SHARE then one DELETE with the hold condition, both in the transaction', async () => {
    process.env.DXOS_DATA_LIFECYCLE = '1'
    await repo.deleteMessagesOlderThan('TC', new Date())
    expect(log).toHaveLength(2)
    expect(log[0]).toContain('FOR SHARE')
    expect(log[1]).toContain('DELETE FROM platform.chat_messages')
    expect(log[1]).toContain('NOT EXISTS')
  })

  it('care requests, switch off: the old statement and no hold; on: lock then the conditional statement', async () => {
    queryRaw.mockResolvedValue([{ n: 4 }])
    const care = new PostgresCareRequestRepository()
    await expect(care.deleteFinishedBefore('TC', new Date())).resolves.toBe(4)
    expect(log.join('\n')).not.toMatch(/legal_holds|FOR SHARE/)
    log.length = 0
    process.env.DXOS_DATA_LIFECYCLE = 'true'
    await expect(care.deleteFinishedBefore('TC', new Date())).resolves.toBe(4)
    expect(log[0]).toContain('FOR SHARE')
    expect(log[1]).toContain('DELETE FROM platform.care_requests')
    expect(log[1]).toContain('NOT EXISTS')
  })
})

describe('redactProofsOfCustomer', () => {
  it('switch off: the proof text of every ticket of the person, no hold in the statement', async () => {
    await redactProofsOfCustomer(tx as never, 'telegram', '42', null)
    const update = stmt('UPDATE platform.care_tickets')!
    expect(update).not.toContain('legal_holds')
  })

  it('switch on: the statement leaves out tickets of a cooperative under a hold', async () => {
    process.env.DXOS_DATA_LIFECYCLE = 'true'
    await redactProofsOfCustomer(tx as never, 'telegram', '42', null)
    const update = stmt('UPDATE platform.care_tickets')!
    expect(update).toContain('NOT EXISTS')
    expect(update).toContain('p.htx_code = platform.care_tickets.htx_code')
  })
})
