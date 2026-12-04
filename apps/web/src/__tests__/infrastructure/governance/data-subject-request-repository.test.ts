/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { Prisma, type PrismaClient } from '@prisma/client'
import { ConflictError, NotFoundError, PolicyCheckUnavailableError, ValidationError } from '@/domain/errors'
import { PrismaDataSubjectRequestRepository } from '@/infrastructure/db/governance/PrismaDataSubjectRequestRepository'

const at = new Date('2026-12-04T01:00:00Z')
const row = (over: Record<string, unknown> = {}) => ({
  id: 'r1', htx_profile_id: 'htx-a', kind: 'access', subject_type: 'household', subject_id: 'hh-1', received_via: 'in_person', status: 'received',
  identity_check: null, refusal_reason: null, legal_hold_id: null, requested_by: 'm1', verified_by: null, decided_by: null,
  created_at: at, verified_at: null, decided_at: null, ...over,
})

function makePrisma() {
  const dataSubjectRequest = { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), updateMany: jest.fn() }
  const household = { findFirst: jest.fn() }
  const htxMembership = { findFirst: jest.fn() }
  const legalHold = { findFirst: jest.fn() }
  const raw = jest.fn().mockResolvedValue([])
  const client = { dataSubjectRequest, household, htxMembership, legalHold, $queryRaw: raw, $executeRaw: jest.fn().mockResolvedValue(1) } as Record<string, unknown>
  client.$transaction = jest.fn(async (fn: (tx: unknown) => unknown) => fn(client))
  return { dataSubjectRequest, household, htxMembership, legalHold, raw, client: client as unknown as PrismaClient }
}

const input = { htxId: 'htx-a', kind: 'access' as const, subjectType: 'household' as const, subjectId: 'hh-1', receivedVia: 'in_person' as const, requestedBy: 'm1', htxCode: 'TC' }
const repoOf = (c: PrismaClient) => new PrismaDataSubjectRequestRepository(c)

describe('record', () => {
  it('stores a request for a household of this cooperative, with the status received', async () => {
    const m = makePrisma()
    m.household.findFirst.mockResolvedValue({ id: 'hh-1' })
    m.dataSubjectRequest.findFirst.mockResolvedValue(null)
    m.dataSubjectRequest.create.mockResolvedValue(row())
    const record = await repoOf(m.client).record(input)
    expect(m.household.findFirst.mock.calls[0][0].where).toEqual({ id: 'hh-1', htx_profile_id: 'htx-a' })
    expect(m.dataSubjectRequest.create.mock.calls[0][0].data).toEqual({
      htx_profile_id: 'htx-a', kind: 'access', subject_type: 'household', subject_id: 'hh-1', received_via: 'in_person', requested_by: 'm1',
    })
    expect(record).toMatchObject({ id: 'r1', status: 'received' })
    expect(record).not.toHaveProperty('htx_profile_id')
    expect(record).not.toHaveProperty('legal_hold_id')
  })

  it('a member user must hold a membership of this cooperative', async () => {
    const m = makePrisma()
    m.htxMembership.findFirst.mockResolvedValue(null)
    await expect(repoOf(m.client).record({ ...input, subjectType: 'member_user', subjectId: 'u-9' })).rejects.toBeInstanceOf(NotFoundError)
    expect(m.htxMembership.findFirst.mock.calls[0][0].where).toEqual({ keycloak_user_id: 'u-9', htx_profile_id: 'htx-a' })
    expect(m.dataSubjectRequest.create).not.toHaveBeenCalled()
  })

  it('a chat customer must be a chat session of this cooperative, and a malformed id is a plain 404', async () => {
    const m = makePrisma()
    await expect(repoOf(m.client).record({ ...input, subjectType: 'chat_customer', subjectId: 'not-a-uuid' })).rejects.toBeInstanceOf(NotFoundError)
    expect(m.raw).not.toHaveBeenCalled()
    m.raw.mockResolvedValue([])
    await expect(repoOf(m.client).record({ ...input, subjectType: 'chat_customer', subjectId: '3f2c1a44-5b6e-4d7f-8a90-123456789abc' })).rejects.toBeInstanceOf(NotFoundError)
    expect(m.raw).toHaveBeenCalledTimes(1)
    m.raw.mockResolvedValue([{ id: 'x' }])
    m.dataSubjectRequest.findFirst.mockResolvedValue(null)
    m.dataSubjectRequest.create.mockResolvedValue(row({ subject_type: 'chat_customer' }))
    await expect(repoOf(m.client).record({ ...input, subjectType: 'chat_customer', subjectId: '3f2c1a44-5b6e-4d7f-8a90-123456789abc' })).resolves.toMatchObject({ subject_type: 'chat_customer' })
  })

  it('a foreign household is 404 and nothing is written', async () => {
    const m = makePrisma()
    m.household.findFirst.mockResolvedValue(null)
    await expect(repoOf(m.client).record(input)).rejects.toBeInstanceOf(NotFoundError)
    expect(m.dataSubjectRequest.create).not.toHaveBeenCalled()
  })

  it('an open request of the same kind for the same subject is a conflict, also when the index catches the race', async () => {
    const m = makePrisma()
    m.household.findFirst.mockResolvedValue({ id: 'hh-1' })
    m.dataSubjectRequest.findFirst.mockResolvedValue({ id: 'r0' })
    await expect(repoOf(m.client).record(input)).rejects.toMatchObject({ code: 'DSR_DUPLICATE_OPEN' })
    expect(m.dataSubjectRequest.findFirst.mock.calls[0][0].where).toEqual({
      htx_profile_id: 'htx-a', kind: 'access', subject_type: 'household', subject_id: 'hh-1', status: { in: ['received', 'verified', 'on_hold'] },
    })
    m.dataSubjectRequest.findFirst.mockResolvedValue(null)
    m.dataSubjectRequest.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }))
    await expect(repoOf(m.client).record(input)).rejects.toBeInstanceOf(ConflictError)
  })

  it('names the actor for the audit event', async () => {
    const m = makePrisma()
    m.household.findFirst.mockResolvedValue({ id: 'hh-1' })
    m.dataSubjectRequest.findFirst.mockResolvedValue(null)
    m.dataSubjectRequest.create.mockResolvedValue(row())
    await repoOf(m.client).record(input)
    const call = (m.client as unknown as { $executeRaw: jest.Mock }).$executeRaw.mock.calls[0]
    expect(call.slice(1)).toContain('user:m1')
  })
})

describe('list', () => {
  it('reads this cooperative only, newest first, one more than the page to find the cursor', async () => {
    const m = makePrisma()
    m.dataSubjectRequest.findMany.mockResolvedValue([row({ id: 'a' }), row({ id: 'b' }), row({ id: 'c' })])
    const page = await repoOf(m.client).list({ htxId: 'htx-a', status: 'received', kind: 'access', limit: 2 })
    expect(m.dataSubjectRequest.findMany.mock.calls[0][0]).toMatchObject({
      where: { htx_profile_id: 'htx-a', status: 'received', kind: 'access' },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      take: 3,
    })
    expect(page.items.map((i) => i.id)).toEqual(['a', 'b'])
    expect(page.next_cursor).toBe('b')
  })

  it('a cursor of another cooperative is refused before any read of the list', async () => {
    const m = makePrisma()
    m.dataSubjectRequest.findFirst.mockResolvedValue(null)
    await expect(repoOf(m.client).list({ htxId: 'htx-a', limit: 50, cursor: 'foreign' })).rejects.toBeInstanceOf(ValidationError)
    expect(m.dataSubjectRequest.findFirst.mock.calls[0][0].where).toEqual({ id: 'foreign', htx_profile_id: 'htx-a' })
    expect(m.dataSubjectRequest.findMany).not.toHaveBeenCalled()
  })

  it('caps the page at 50', async () => {
    const m = makePrisma()
    m.dataSubjectRequest.findMany.mockResolvedValue([])
    await repoOf(m.client).list({ htxId: 'htx-a', limit: 500 })
    expect(m.dataSubjectRequest.findMany.mock.calls[0][0].take).toBe(51)
  })
})

describe('verify', () => {
  it('moves a received request of this cooperative with a guarded update', async () => {
    const m = makePrisma()
    m.dataSubjectRequest.findFirst.mockResolvedValue(row())
    m.dataSubjectRequest.updateMany.mockResolvedValue({ count: 1 })
    m.dataSubjectRequest.findFirst.mockResolvedValueOnce(row()).mockResolvedValueOnce(row({ status: 'verified', identity_check: 'known_in_person', verified_by: 'm2' }))
    const record = await repoOf(m.client).verify({ htxId: 'htx-a', id: 'r1', identityCheck: 'known_in_person', verifiedBy: 'm2' })
    const call = m.dataSubjectRequest.updateMany.mock.calls[0][0]
    expect(call.where).toEqual({ id: 'r1', htx_profile_id: 'htx-a', status: 'received' })
    expect(call.data).toMatchObject({ status: 'verified', identity_check: 'known_in_person', verified_by: 'm2' })
    expect(record.status).toBe('verified')
  })

  it('is 404 for another cooperative, 409 from any other status, and 409 for the loser of a race', async () => {
    const m = makePrisma()
    m.dataSubjectRequest.findFirst.mockResolvedValue(null)
    await expect(repoOf(m.client).verify({ htxId: 'htx-b', id: 'r1', identityCheck: 'known_in_person', verifiedBy: 'm2' })).rejects.toBeInstanceOf(NotFoundError)
    m.dataSubjectRequest.findFirst.mockResolvedValue(row({ status: 'verified' }))
    await expect(repoOf(m.client).verify({ htxId: 'htx-a', id: 'r1', identityCheck: 'known_in_person', verifiedBy: 'm2' })).rejects.toMatchObject({ code: 'DSR_STATE_CONFLICT' })
    m.dataSubjectRequest.findFirst.mockResolvedValue(row())
    m.dataSubjectRequest.updateMany.mockResolvedValue({ count: 0 })
    await expect(repoOf(m.client).verify({ htxId: 'htx-a', id: 'r1', identityCheck: 'known_in_person', verifiedBy: 'm2' })).rejects.toMatchObject({ code: 'DSR_STATE_CONFLICT' })
  })
})

describe('decide', () => {
  const verifiedDelete = row({ status: 'verified', kind: 'delete', identity_check: 'account_login', verified_by: 'm1', verified_at: at })
  const decide = (c: PrismaClient, over: Record<string, unknown> = {}) =>
    repoOf(c).decide({ htxId: 'htx-a', id: 'r1', outcome: 'fulfilled', decidedBy: 'm1', ...over } as never)

  it('fulfils an access request without reading any hold', async () => {
    const m = makePrisma()
    m.dataSubjectRequest.findFirst.mockResolvedValueOnce(row({ status: 'verified', identity_check: 'account_login' })).mockResolvedValueOnce(row({ status: 'fulfilled' }))
    m.dataSubjectRequest.updateMany.mockResolvedValue({ count: 1 })
    const out = await decide(m.client)
    expect(out).toMatchObject({ onHold: false, request: { status: 'fulfilled' } })
    expect(m.legalHold.findFirst).not.toHaveBeenCalled()
    expect(m.dataSubjectRequest.updateMany.mock.calls[0][0].where).toEqual({ id: 'r1', htx_profile_id: 'htx-a', status: 'verified' })
    expect(m.dataSubjectRequest.updateMany.mock.calls[0][0].data).toMatchObject({ status: 'fulfilled', decided_by: 'm1', legal_hold_id: null })
  })

  it('a delete request under a hold becomes on_hold with the hold id, commits, and reports onHold', async () => {
    const m = makePrisma()
    m.dataSubjectRequest.findFirst.mockResolvedValueOnce(verifiedDelete).mockResolvedValueOnce(row({ status: 'on_hold', kind: 'delete', legal_hold_id: 'h1' }))
    m.legalHold.findFirst.mockResolvedValue({ id: 'h1' })
    m.dataSubjectRequest.updateMany.mockResolvedValue({ count: 1 })
    const out = await decide(m.client)
    expect(out.onHold).toBe(true)
    expect(m.legalHold.findFirst.mock.calls[0][0].where).toEqual({
      htx_profile_id: 'htx-a', released_at: null, OR: [{ scope_type: 'household', scope_id: 'hh-1' }, { scope_type: 'htx', scope_id: '*' }],
    })
    expect(m.dataSubjectRequest.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: 'r1', htx_profile_id: 'htx-a', status: 'verified' }, data: { status: 'on_hold', legal_hold_id: 'h1' },
    })
    expect(out.request).not.toHaveProperty('legal_hold_id')
  })

  it('an already on_hold request that is still held writes nothing', async () => {
    const m = makePrisma()
    m.dataSubjectRequest.findFirst.mockResolvedValueOnce({ ...verifiedDelete, status: 'on_hold', legal_hold_id: 'h1' }).mockResolvedValueOnce(row({ status: 'on_hold' }))
    m.legalHold.findFirst.mockResolvedValue({ id: 'h2' })
    const out = await decide(m.client)
    expect(out.onHold).toBe(true)
    expect(m.dataSubjectRequest.updateMany).not.toHaveBeenCalled()
  })

  it('a member user delete reads the whole-cooperative scope', async () => {
    const m = makePrisma()
    m.dataSubjectRequest.findFirst.mockResolvedValueOnce({ ...verifiedDelete, subject_type: 'member_user', subject_id: 'u-1' }).mockResolvedValueOnce(row({ status: 'fulfilled' }))
    m.legalHold.findFirst.mockResolvedValue(null)
    m.dataSubjectRequest.updateMany.mockResolvedValue({ count: 1 })
    await decide(m.client)
    expect(m.legalHold.findFirst.mock.calls[0][0].where).toEqual({
      htx_profile_id: 'htx-a', released_at: null, OR: [{ scope_type: 'htx', scope_id: '*' }, { scope_type: 'htx', scope_id: '*' }],
    })
  })

  it('a delete request with no hold is fulfilled, from on_hold too, and the hold link is cleared', async () => {
    const m = makePrisma()
    m.dataSubjectRequest.findFirst.mockResolvedValueOnce({ ...verifiedDelete, status: 'on_hold', legal_hold_id: 'h1' }).mockResolvedValueOnce(row({ status: 'fulfilled' }))
    m.legalHold.findFirst.mockResolvedValue(null)
    m.dataSubjectRequest.updateMany.mockResolvedValue({ count: 1 })
    const out = await decide(m.client)
    expect(out.onHold).toBe(false)
    expect(m.dataSubjectRequest.updateMany.mock.calls[0][0]).toMatchObject({ where: { status: 'on_hold' }, data: { status: 'fulfilled', legal_hold_id: null } })
  })

  it('takes a shared lock on the cooperative row before the hold read of a delete request, and not for the other kinds', async () => {
    const m = makePrisma()
    const exec = (m.client as unknown as { $executeRaw: jest.Mock }).$executeRaw
    m.dataSubjectRequest.findFirst.mockResolvedValueOnce(verifiedDelete).mockResolvedValueOnce(row({ status: 'fulfilled' }))
    m.legalHold.findFirst.mockResolvedValue(null)
    m.dataSubjectRequest.updateMany.mockResolvedValue({ count: 1 })
    await decide(m.client)
    const lockCall = exec.mock.calls.findIndex((c) => String(c[0].join('?')).includes('FOR SHARE'))
    expect(lockCall).toBeGreaterThan(-1)
    expect(exec.mock.calls[lockCall][1]).toBe('htx-a')
    expect(exec.mock.invocationCallOrder[lockCall]).toBeLessThan(m.legalHold.findFirst.mock.invocationCallOrder[0])
    const other = makePrisma()
    other.dataSubjectRequest.findFirst.mockResolvedValueOnce(row({ status: 'verified', identity_check: 'account_login' })).mockResolvedValueOnce(row({ status: 'fulfilled' }))
    other.dataSubjectRequest.updateMany.mockResolvedValue({ count: 1 })
    await decide(other.client)
    const execOther = (other.client as unknown as { $executeRaw: jest.Mock }).$executeRaw
    expect(execOther.mock.calls.some((c) => String(c[0].join('?')).includes('FOR SHARE'))).toBe(false)
  })

  it('a hold that cannot be read is 503 and changes nothing', async () => {
    const m = makePrisma()
    m.dataSubjectRequest.findFirst.mockResolvedValue(verifiedDelete)
    m.legalHold.findFirst.mockRejectedValue(new Error('connection lost'))
    await expect(decide(m.client)).rejects.toBeInstanceOf(PolicyCheckUnavailableError)
    expect(m.dataSubjectRequest.updateMany).not.toHaveBeenCalled()
  })

  it('a hold that disappears between the two reads is treated as unreadable', async () => {
    const m = makePrisma()
    m.dataSubjectRequest.findFirst.mockResolvedValue(verifiedDelete)
    m.legalHold.findFirst.mockResolvedValueOnce({ id: 'h1' }).mockResolvedValueOnce(null)
    await expect(decide(m.client)).rejects.toBeInstanceOf(PolicyCheckUnavailableError)
    expect(m.dataSubjectRequest.updateMany).not.toHaveBeenCalled()
  })

  it('refuses with a reason, clears nothing it should keep, and reads no hold', async () => {
    const m = makePrisma()
    m.dataSubjectRequest.findFirst.mockResolvedValueOnce(verifiedDelete).mockResolvedValueOnce(row({ status: 'refused' }))
    m.dataSubjectRequest.updateMany.mockResolvedValue({ count: 1 })
    await decide(m.client, { outcome: 'refused', refusalReason: 'legal_obligation_to_keep' })
    expect(m.legalHold.findFirst).not.toHaveBeenCalled()
    expect(m.dataSubjectRequest.updateMany.mock.calls[0][0].data).toMatchObject({ status: 'refused', refusal_reason: 'legal_obligation_to_keep', legal_hold_id: null })
  })

  it('is 404 for another cooperative, 400 for a bad reason, 409 for a final request and for the loser of a race', async () => {
    const m = makePrisma()
    m.dataSubjectRequest.findFirst.mockResolvedValue(null)
    await expect(decide(m.client)).rejects.toBeInstanceOf(NotFoundError)
    m.dataSubjectRequest.findFirst.mockResolvedValue(verifiedDelete)
    await expect(decide(m.client, { outcome: 'refused' })).rejects.toBeInstanceOf(ValidationError)
    m.dataSubjectRequest.findFirst.mockResolvedValue(row({ status: 'fulfilled' }))
    await expect(decide(m.client)).rejects.toMatchObject({ code: 'DSR_STATE_CONFLICT' })
    m.dataSubjectRequest.findFirst.mockResolvedValue(row({ status: 'verified' }))
    m.dataSubjectRequest.updateMany.mockResolvedValue({ count: 0 })
    await expect(decide(m.client)).rejects.toMatchObject({ code: 'DSR_STATE_CONFLICT' })
  })
})
