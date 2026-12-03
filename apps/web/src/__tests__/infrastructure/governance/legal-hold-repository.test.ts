/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { PrismaClient } from '@prisma/client'
import { ForbiddenError, ValidationError } from '@/domain/errors'
import { PrismaLegalHoldRepository } from '@/infrastructure/db/governance/PrismaLegalHoldRepository'
import { createLegalHoldPort } from '@/infrastructure/db/governance/createLegalHoldPort'

const placedAt = new Date('2026-12-04T01:00:00Z')
const row = (over: Record<string, unknown> = {}) => ({
  id: 'h1',
  htx_profile_id: 'htx-a',
  scope_type: 'lot',
  scope_id: 'lot-1',
  reason: 'Tranh chấp',
  placed_by: 'u1',
  placed_at: placedAt,
  released_by: null,
  released_at: null,
  metadata: { case: 'X' },
  ...over,
})

function makePrisma() {
  const legalHold = { findFirst: jest.fn(), create: jest.fn(), updateMany: jest.fn(), findUnique: jest.fn() }
  return { legalHold, client: { legalHold } as unknown as PrismaClient }
}

describe('PrismaLegalHoldRepository', () => {
  it('isHeld asks one query: exact scope or the cooperative-wide hold of the same cooperative, active only', async () => {
    const { legalHold, client } = makePrisma()
    legalHold.findFirst.mockResolvedValue({ id: 'h1' })
    await expect(new PrismaLegalHoldRepository(client).isHeld({ htxId: 'htx-a', scopeType: 'lot', scopeId: 'lot-1' })).resolves.toBe(true)
    expect(legalHold.findFirst).toHaveBeenCalledTimes(1)
    expect(legalHold.findFirst.mock.calls[0][0].where).toEqual({
      htx_profile_id: 'htx-a',
      released_at: null,
      OR: [{ scope_type: 'lot', scope_id: 'lot-1' }, { scope_type: 'htx', scope_id: '*' }],
    })
  })

  it('isHeld is false when nothing matches', async () => {
    const { legalHold, client } = makePrisma()
    legalHold.findFirst.mockResolvedValue(null)
    await expect(new PrismaLegalHoldRepository(client).isHeld({ htxId: 'htx-a', scopeType: 'lot', scopeId: 'x' })).resolves.toBe(false)
  })

  it('placeHold trims the reason, stores it and maps the row', async () => {
    const { legalHold, client } = makePrisma()
    legalHold.create.mockResolvedValue(row())
    const record = await new PrismaLegalHoldRepository(client).placeHold({
      htxId: 'htx-a', scopeType: 'lot', scopeId: 'lot-1', reason: '  Tranh chấp  ', placedBy: 'u1', metadata: { case: 'X' },
    })
    expect(legalHold.create.mock.calls[0][0].data).toMatchObject({ htx_profile_id: 'htx-a', scope_type: 'lot', scope_id: 'lot-1', reason: 'Tranh chấp', placed_by: 'u1', metadata: { case: 'X' } })
    expect(record).toEqual({
      id: 'h1', htxId: 'htx-a', scopeType: 'lot', scopeId: 'lot-1', reason: 'Tranh chấp', placedBy: 'u1',
      placedAt, releasedBy: null, releasedAt: null, metadata: { case: 'X' },
    })
  })

  it.each([['blank reason', { reason: '   ' }], ['empty scope id', { scopeId: '' }], ['bad scope type', { scopeType: 'farm' }]])('placeHold refuses %s without touching the database', async (_n, over) => {
    const { legalHold, client } = makePrisma()
    await expect(
      new PrismaLegalHoldRepository(client).placeHold({ htxId: 'htx-a', scopeType: 'lot', scopeId: 'lot-1', reason: 'r', placedBy: 'u1', ...over } as never),
    ).rejects.toBeInstanceOf(ValidationError)
    expect(legalHold.create).not.toHaveBeenCalled()
  })

  it('releaseHold updates only an active row of that cooperative and returns the released row', async () => {
    const { legalHold, client } = makePrisma()
    legalHold.updateMany.mockResolvedValue({ count: 1 })
    legalHold.findUnique.mockResolvedValue(row({ released_by: 'u2', released_at: placedAt }))
    const record = await new PrismaLegalHoldRepository(client).releaseHold({ id: 'h1', htxId: 'htx-a', releasedBy: 'u2' })
    expect(legalHold.updateMany.mock.calls[0][0].where).toEqual({ id: 'h1', htx_profile_id: 'htx-a', released_at: null })
    expect(legalHold.updateMany.mock.calls[0][0].data).toMatchObject({ released_by: 'u2' })
    expect(record).toMatchObject({ releasedBy: 'u2', releasedAt: placedAt })
  })

  it('releaseHold returns null when no active row of that cooperative matches', async () => {
    const { legalHold, client } = makePrisma()
    legalHold.updateMany.mockResolvedValue({ count: 0 })
    await expect(new PrismaLegalHoldRepository(client).releaseHold({ id: 'h1', htxId: 'htx-b', releasedBy: 'u2' })).resolves.toBeNull()
    expect(legalHold.findUnique).not.toHaveBeenCalled()
  })
})

describe('createLegalHoldPort', () => {
  const original = process.env.DXOS_DATA_LIFECYCLE
  afterEach(() => {
    if (original === undefined) delete process.env.DXOS_DATA_LIFECYCLE
    else process.env.DXOS_DATA_LIFECYCLE = original
  })

  it('with the flag off, nothing is held, no query runs and place/release refuse', async () => {
    delete process.env.DXOS_DATA_LIFECYCLE
    const { legalHold, client } = makePrisma()
    const port = createLegalHoldPort(client)
    await expect(port.isHeld({ htxId: 'htx-a', scopeType: 'htx', scopeId: '*' })).resolves.toBe(false)
    await expect(port.placeHold({ htxId: 'htx-a', scopeType: 'lot', scopeId: 'l', reason: 'r', placedBy: 'u' })).rejects.toBeInstanceOf(ForbiddenError)
    await expect(port.releaseHold({ id: 'h1', htxId: 'htx-a', releasedBy: 'u' })).rejects.toMatchObject({ code: 'DATA_LIFECYCLE_DISABLED' })
    expect(Object.values(legalHold).every((fn) => fn.mock.calls.length === 0)).toBe(true)
  })

  it('with the flag on, it is the real repository', () => {
    process.env.DXOS_DATA_LIFECYCLE = '1'
    expect(createLegalHoldPort(makePrisma().client)).toBeInstanceOf(PrismaLegalHoldRepository)
  })
})
