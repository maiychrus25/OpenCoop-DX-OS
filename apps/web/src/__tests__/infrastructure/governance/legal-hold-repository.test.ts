/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { PrismaClient } from '@prisma/client'
import { matchesLegalHold } from '@/domain/governance/legal-hold'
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
  const queryRaw = jest.fn().mockResolvedValue([])
  const client = { legalHold, $queryRaw: queryRaw, $transaction: (fn: (t: unknown) => unknown) => fn(client) } as unknown as PrismaClient
  return { legalHold, queryRaw, client }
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

  it('placeHold locks the cooperative row FOR NO KEY UPDATE, in the same transaction, before it inserts', async () => {
    const { legalHold, queryRaw, client } = makePrisma()
    const order: string[] = []
    queryRaw.mockImplementation(async () => (order.push('lock'), []))
    legalHold.create.mockImplementation(async () => (order.push('insert'), row()))
    await new PrismaLegalHoldRepository(client).placeHold({ htxId: 'htx-a', scopeType: 'lot', scopeId: 'lot-1', reason: 'r', placedBy: 'u1' })
    expect(order).toEqual(['lock', 'insert'])
    expect((queryRaw.mock.calls[0][0] as string[]).join('?').replace(/\s+/g, ' ')).toContain('FROM core.htx_profiles WHERE id = ? FOR NO KEY UPDATE')
    expect(queryRaw.mock.calls[0][1]).toBe('htx-a')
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

  it.each([['blank reason', { reason: '   ' }], ['empty scope id', { scopeId: '' }], ['bad scope type', { scopeType: 'farm' }], ['htx scope with another id', { scopeType: 'htx', scopeId: 'x' }], ['wildcard on another type', { scopeType: 'lot', scopeId: '*' }]])('placeHold refuses %s without touching the database', async (_n, over) => {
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

describe('missing ids never reach Prisma', () => {
  const none = undefined as unknown as string
  it.each([
    ['isHeld without htxId', (r: PrismaLegalHoldRepository) => r.isHeld({ htxId: none, scopeType: 'lot', scopeId: 'l' })],
    ['isHeld without scopeId', (r: PrismaLegalHoldRepository) => r.isHeld({ htxId: 'a', scopeType: 'lot', scopeId: none })],
    ['isHeld without scopeType', (r: PrismaLegalHoldRepository) => r.isHeld({ htxId: 'a', scopeType: none as never, scopeId: 'l' })],
    ['placeHold without htxId', (r: PrismaLegalHoldRepository) => r.placeHold({ htxId: none, scopeType: 'lot', scopeId: 'l', reason: 'r', placedBy: 'u' })],
    ['placeHold without placedBy', (r: PrismaLegalHoldRepository) => r.placeHold({ htxId: 'a', scopeType: 'lot', scopeId: 'l', reason: 'r', placedBy: none })],
    ['placeHold without scopeId', (r: PrismaLegalHoldRepository) => r.placeHold({ htxId: 'a', scopeType: 'lot', scopeId: none, reason: 'r', placedBy: 'u' })],
    ['releaseHold without id', (r: PrismaLegalHoldRepository) => r.releaseHold({ id: none, htxId: 'a', releasedBy: 'u' })],
    ['releaseHold without htxId', (r: PrismaLegalHoldRepository) => r.releaseHold({ id: 'h', htxId: none, releasedBy: 'u' })],
    ['releaseHold without releasedBy', (r: PrismaLegalHoldRepository) => r.releaseHold({ id: 'h', htxId: 'a', releasedBy: none })],
  ])('%s', async (_n, call) => {
    const { legalHold, client } = makePrisma()
    await expect(call(new PrismaLegalHoldRepository(client))).rejects.toBeInstanceOf(ValidationError)
    expect(Object.values(legalHold).every((fn) => fn.mock.calls.length === 0)).toBe(true)
  })
})

describe('the repository query agrees with matchesLegalHold', () => {
  const types = ['htx', 'household', 'lot', 'settlement_period', 'document'] as const
  const ids = ['*', 'x', 'y']
  // Prisma where semantics for the keys the repository uses, applied to in-memory rows.
  const matches = (where: Record<string, unknown>, h: Record<string, unknown>): boolean =>
    Object.entries(where).every(([k, v]) =>
      k === 'OR' ? (v as Record<string, unknown>[]).some((w) => matches(w, h)) : h[k] === v)
  it('holds for every stored hold shape and every asked scope, in two cooperatives', async () => {
    for (const hold of types.flatMap((t) => ids.map((i) => ({ t, i }))).filter(({ t, i }) => (t === 'htx') === (i === '*'))) {
      for (const holdHtx of ['a', 'b']) {
        for (const t of types) for (const i of ids) {
          const { legalHold, client } = makePrisma()
          legalHold.findFirst.mockImplementation(async ({ where }: { where: Record<string, unknown> }) =>
            matches(where, { htx_profile_id: holdHtx, scope_type: hold.t, scope_id: hold.i, released_at: null }) ? { id: 'h' } : null)
          const scope = { htxId: 'a', scopeType: t, scopeId: i }
          const record = { htxId: holdHtx, scopeType: hold.t, scopeId: hold.i, releasedAt: null }
          expect(await new PrismaLegalHoldRepository(client).isHeld(scope)).toBe(matchesLegalHold(record, scope))
        }
      }
    }
  })
})

describe('createLegalHoldPort', () => {
  const original = process.env.DXOS_DATA_LIFECYCLE
  afterEach(() => {
    if (original === undefined) delete process.env.DXOS_DATA_LIFECYCLE
    else process.env.DXOS_DATA_LIFECYCLE = original
  })

  it('with the flag off, isHeld still asks the table, and place/release refuse without a query', async () => {
    delete process.env.DXOS_DATA_LIFECYCLE
    const { legalHold, client } = makePrisma()
    legalHold.findFirst.mockResolvedValueOnce({ id: 'h1' }).mockResolvedValueOnce(null)
    const port = createLegalHoldPort(client)
    // A hold placed while the flag was on keeps protecting after a config rollback.
    await expect(port.isHeld({ htxId: 'htx-a', scopeType: 'htx', scopeId: '*' })).resolves.toBe(true)
    await expect(port.isHeld({ htxId: 'htx-a', scopeType: 'lot', scopeId: 'l' })).resolves.toBe(false)
    expect(legalHold.findFirst).toHaveBeenCalledTimes(2)
    await expect(port.placeHold({ htxId: 'htx-a', scopeType: 'lot', scopeId: 'l', reason: 'r', placedBy: 'u' })).rejects.toBeInstanceOf(ForbiddenError)
    await expect(port.releaseHold({ id: 'h1', htxId: 'htx-a', releasedBy: 'u' })).rejects.toMatchObject({ code: 'DATA_LIFECYCLE_DISABLED' })
    expect(legalHold.create).not.toHaveBeenCalled()
    expect(legalHold.updateMany).not.toHaveBeenCalled()
  })

  it('with the flag on, it is the real repository', () => {
    process.env.DXOS_DATA_LIFECYCLE = '1'
    expect(createLegalHoldPort(makePrisma().client)).toBeInstanceOf(PrismaLegalHoldRepository)
  })
})
