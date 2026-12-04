/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { deleteHoldFor, heldHtxCodes, holdPortWhenEnabled } from '@/infrastructure/db/governance/held-cooperatives'

const findMany = jest.fn()
const findFirst = jest.fn()
const db = { legalHold: { findMany: (...a: unknown[]) => findMany(...a), findFirst: (...a: unknown[]) => findFirst(...a) } } as never

afterEach(() => {
  jest.clearAllMocks()
  delete process.env.DXOS_DATA_LIFECYCLE
})

describe('heldHtxCodes', () => {
  it('asks once for the active whole-cooperative holds and returns the cooperative codes', async () => {
    findMany.mockResolvedValue([{ htx_profile: { htx_code: 'A' } }, { htx_profile: { htx_code: 'B' } }])
    await expect(heldHtxCodes(db)).resolves.toEqual(new Set(['A', 'B']))
    expect(findMany).toHaveBeenCalledTimes(1)
    expect(findMany.mock.calls[0][0].where).toMatchObject({ released_at: null, scope_type: 'htx', scope_id: '*' })
  })

  it('narrows to the given codes when some are given', async () => {
    findMany.mockResolvedValue([])
    await heldHtxCodes(db, ['A'])
    expect(findMany.mock.calls[0][0].where.htx_profile).toEqual({ htx_code: { in: ['A'] } })
  })

  it('lets a database error through, so the caller can fail closed', async () => {
    findMany.mockRejectedValue(new Error('db down'))
    await expect(heldHtxCodes(db)).rejects.toThrow('db down')
  })
})

describe('holdPortWhenEnabled', () => {
  it('is undefined while the data lifecycle switch is off: no hold is consulted', () => {
    expect(holdPortWhenEnabled(db)).toBeUndefined()
  })

  it('is a port that reads the hold table while the switch is on', async () => {
    process.env.DXOS_DATA_LIFECYCLE = 'true'
    findFirst.mockResolvedValue({ id: 'h1' })
    await expect(holdPortWhenEnabled(db)!.isHeld({ htxId: 'p1', scopeType: 'htx', scopeId: '*' })).resolves.toBe(true)
  })
})

describe('deleteHoldFor', () => {
  it('is undefined while the switch is off, and carries the cooperative id while it is on', () => {
    expect(deleteHoldFor('p-1', db)).toBeUndefined()
    process.env.DXOS_DATA_LIFECYCLE = '1'
    expect(deleteHoldFor('p-1', db)).toMatchObject({ htxId: 'p-1', port: { isHeld: expect.any(Function) } })
  })
})
