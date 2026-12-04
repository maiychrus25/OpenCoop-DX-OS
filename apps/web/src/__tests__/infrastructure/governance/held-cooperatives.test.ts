/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { PolicyCheckUnavailableError } from '@/domain/errors'
import { LegalHoldActiveError } from '@/domain/governance/legal-hold'
import { OBJECT_DELETE_TX_TIMEOUT_MS, deleteHoldFor, heldHtxCodes, ifNotHeld, lockAndAssertNotHeld, notHeldSql } from '@/infrastructure/db/governance/held-cooperatives'

const findMany = jest.fn()
const findFirst = jest.fn()
const queryRaw = jest.fn()
const order: string[] = []
const tx = {
  $queryRaw: (...a: unknown[]) => {
    order.push('lock')
    return queryRaw(...a)
  },
  legalHold: {
    findMany: (...a: unknown[]) => {
      order.push('read')
      return findMany(...a)
    },
    findFirst: (...a: unknown[]) => {
      order.push('read')
      return findFirst(...a)
    },
  },
} as never
const sqlText = (call: unknown[]) => (call[0] as string[]).join('?').replace(/\s+/g, ' ')

beforeEach(() => {
  jest.clearAllMocks()
  order.length = 0
  queryRaw.mockResolvedValue([])
})
afterEach(() => {
  delete process.env.DXOS_DATA_LIFECYCLE
})

describe('heldHtxCodes', () => {
  it('asks once for the active whole-cooperative holds and returns the cooperative codes', async () => {
    findMany.mockResolvedValue([{ htx_profile: { htx_code: 'A' } }, { htx_profile: { htx_code: 'B' } }])
    await expect(heldHtxCodes(tx)).resolves.toEqual(new Set(['A', 'B']))
    expect(findMany).toHaveBeenCalledTimes(1)
    expect(findMany.mock.calls[0][0].where).toMatchObject({ released_at: null, scope_type: 'htx', scope_id: '*' })
  })

  it('narrows to the given codes when some are given', async () => {
    findMany.mockResolvedValue([])
    await heldHtxCodes(tx, ['A'])
    expect(findMany.mock.calls[0][0].where.htx_profile).toEqual({ htx_code: { in: ['A'] } })
  })

  it('lets a database error through, so the caller can fail closed', async () => {
    findMany.mockRejectedValue(new Error('db down'))
    await expect(heldHtxCodes(tx)).rejects.toThrow('db down')
  })
})

describe('deleteHoldFor', () => {
  it('is undefined while the switch is off, and carries the cooperative id while it is on', () => {
    expect(deleteHoldFor('p-1')).toBeUndefined()
    process.env.DXOS_DATA_LIFECYCLE = '1'
    expect(deleteHoldFor('p-1')).toEqual({ htxId: 'p-1' })
  })
})

describe('lockAndAssertNotHeld', () => {
  const hold = { htxId: 'p-1' }

  it('no hold given (switch off): nothing is locked and nothing is read', async () => {
    await lockAndAssertNotHeld(tx, undefined, 'hh-1')
    expect(order).toEqual([])
  })

  it('locks the cooperative FOR SHARE first, then reads the hold of the household scope; not held passes', async () => {
    findFirst.mockResolvedValue(null)
    await lockAndAssertNotHeld(tx, hold, 'hh-1')
    expect(order).toEqual(['lock', 'read'])
    expect(sqlText(queryRaw.mock.calls[0])).toContain('FROM core.htx_profiles WHERE id = ? FOR SHARE')
    expect(findFirst.mock.calls[0][0].where).toMatchObject({ htx_profile_id: 'p-1', OR: [{ scope_type: 'household', scope_id: 'hh-1' }, { scope_type: 'htx', scope_id: '*' }] })
  })

  it('a row without a household is read on the cooperative scope', async () => {
    findFirst.mockResolvedValue(null)
    await lockAndAssertNotHeld(tx, hold, null)
    expect(findFirst.mock.calls[0][0].where.OR[0]).toEqual({ scope_type: 'htx', scope_id: '*' })
  })

  it('held: 409 with a plain sentence and no id anywhere in the message or the body details', async () => {
    findFirst.mockResolvedValue({ id: 'h1' })
    const err = await lockAndAssertNotHeld(tx, hold, '7f3c1b2e-8a5d-4c1b-9d57-0c8e8b0a1f11').catch((e) => e)
    expect(err).toBeInstanceOf(LegalHoldActiveError)
    expect(err.code).toBe('LEGAL_HOLD_ACTIVE')
    expect(err.message).toBe('Dữ liệu này đang bị phong tỏa pháp lý nên chưa thể xóa.')
    expect(err.details).toEqual({})
    expect(JSON.stringify([err.message, err.details])).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}|p-1|hh-1/)
  })

  it('the lock or the read fails, or the cooperative is unknown: 503 (fail closed)', async () => {
    queryRaw.mockRejectedValue(new Error('db down'))
    await expect(lockAndAssertNotHeld(tx, hold, 'hh-1')).rejects.toBeInstanceOf(PolicyCheckUnavailableError)
    queryRaw.mockResolvedValue([])
    findFirst.mockRejectedValue(new Error('db down'))
    await expect(lockAndAssertNotHeld(tx, hold, 'hh-1')).rejects.toBeInstanceOf(PolicyCheckUnavailableError)
    await expect(lockAndAssertNotHeld(tx, { htxId: '' }, 'hh-1')).rejects.toBeInstanceOf(PolicyCheckUnavailableError)
  })
})

describe('ifNotHeld', () => {
  const txOptions = jest.fn()
  const db = { $transaction: (fn: (t: unknown) => unknown, options: unknown) => (txOptions(options), fn(tx)) } as never

  it('locks, reads, then runs the action inside the same transaction when not held', async () => {
    findMany.mockResolvedValue([])
    const action = jest.fn(async () => {
      order.push('action')
    })
    await expect(ifNotHeld('TC', action, db)).resolves.toBe(true)
    expect(order).toEqual(['lock', 'read', 'action'])
    expect(txOptions).toHaveBeenCalledWith({ timeout: OBJECT_DELETE_TX_TIMEOUT_MS, maxWait: OBJECT_DELETE_TX_TIMEOUT_MS })
    expect(OBJECT_DELETE_TX_TIMEOUT_MS).toBeGreaterThan(5000)
  })

  it('held: the action never runs and the answer says so', async () => {
    findMany.mockResolvedValue([{ htx_profile: { htx_code: 'TC' } }])
    const action = jest.fn()
    await expect(ifNotHeld('TC', action, db)).resolves.toBe(false)
    expect(action).not.toHaveBeenCalled()
  })

  it('a failed read lets the error out and the action never runs', async () => {
    findMany.mockRejectedValue(new Error('db down'))
    const action = jest.fn()
    await expect(ifNotHeld('TC', action, db)).rejects.toThrow('db down')
    expect(action).not.toHaveBeenCalled()
  })
})

describe('notHeldSql', () => {
  it('is a NOT EXISTS over the active whole-cooperative hold of the cooperative of the row', () => {
    const text = notHeldSql('platform.chat_messages.htx_code').text.replace(/\s+/g, ' ')
    expect(text).toContain('NOT EXISTS')
    expect(text).toContain('core.legal_holds')
    expect(text).toContain("p.htx_code = platform.chat_messages.htx_code AND h.released_at IS NULL AND h.scope_type = 'htx' AND h.scope_id = '*'")
  })
})
