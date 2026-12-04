/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { requireTenant } from '@/lib/api/tenant'
import type { DataQualityIssue } from '@/domain/data-quality/ports/DataQualityIssueRepository'
import * as list from '@/app/api/data-quality/issues/route'
import * as acknowledge from '@/app/api/data-quality/issues/[id]/acknowledge/route'
import * as resolve from '@/app/api/data-quality/issues/[id]/resolve/route'

// An in-memory stand-in for the table: the same guarded moves (OPEN to ACKNOWLEDGED, then closed once) and the same cooperative filter.
const mockStore: DataQualityIssue[] = []
const mockCalls = { resolve: 0, acknowledge: 0 }
jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/infrastructure/db/data-quality/PrismaDataQualityIssueRepository', () => ({
  PrismaDataQualityIssueRepository: class {
    async get(htx: string, id: string) { return mockStore.find((i) => i.htx_profile_id === htx && i.id === id) ?? null }
    async list(htx: string, roles: string[], status: string, limit: number, cursor: string | null) {
      const all = mockStore.filter((i) => i.htx_profile_id === htx && roles.includes(i.owner_role) && i.status === status)
      const from = cursor ? all.findIndex((i) => i.id === cursor) + 1 : 0
      const items = all.slice(from, from + limit)
      return { items, next_cursor: from + limit < all.length ? items[items.length - 1].id : null }
    }
    async acknowledge(htx: string, id: string, actor: string) {
      const row = mockStore.find((i) => i.htx_profile_id === htx && i.id === id && i.status === 'OPEN')
      if (!row) return null
      mockCalls.acknowledge++
      Object.assign(row, { status: 'ACKNOWLEDGED', acknowledged_at: new Date('2026-12-05T01:00:00Z'), acknowledged_by_id: actor })
      return row
    }
    async resolve(htx: string, id: string, actor: string, outcome: string, note: string, ref: string | null) {
      const row = mockStore.find((i) => i.htx_profile_id === htx && i.id === id && (i.status === 'OPEN' || i.status === 'ACKNOWLEDGED'))
      if (!row) return null
      mockCalls.resolve++
      Object.assign(row, { status: outcome, exclude_from_kpi: false, resolved_at: new Date('2026-12-05T02:00:00Z'), resolved_by_id: actor, resolution_note: note, resolution_ref: ref })
      return row
    }
  },
}))

const issue = (over: Partial<DataQualityIssue> & { id: string }): DataQualityIssue => ({
  htx_profile_id: 'htx-tc', rule_id: 'DQ-VAL-06', severity: 'P0_BLOCKER', source_table: 'core.metric_observations', source_record_id: `rec-${over.id}`,
  data_status: 'real', status: 'OPEN', owner_role: 'manager', exclude_from_kpi: true, detected_at: new Date('2026-12-04T01:00:00Z'),
  acknowledged_at: null, acknowledged_by_id: null, resolved_at: null, resolved_by_id: null, resolution_note: null, resolution_ref: null, detail: { source_hash: 'h1' },
  ...over,
})
const signIn = (role: string, htx = 'htx-tc') => (requireTenant as jest.Mock).mockResolvedValue({ userId: `${role}-1`, role, htxCode: 'TC', htxProfileId: htx })
const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
const get = (query = '') => list.GET(new Request(`http://x/api/data-quality/issues${query}`), {})
const ack = (id: string) => acknowledge.POST(new Request(`http://x/api/data-quality/issues/${id}/acknowledge`, { method: 'POST' }), ctx(id))
const close = (id: string, body: unknown) => resolve.POST(new Request(`http://x/api/data-quality/issues/${id}/resolve`, { method: 'POST', body: JSON.stringify(body) }), ctx(id))
const NOTE = 'checked with the source, a clean rerun'
const before = process.env.DXOS_METRIC_SHADOW

beforeEach(() => {
  jest.clearAllMocks()
  process.env.DXOS_METRIC_SHADOW = '1'
  mockCalls.resolve = 0
  mockCalls.acknowledge = 0
  mockStore.length = 0
  mockStore.push(
    issue({ id: 'm1' }),
    issue({ id: 'a1', rule_id: 'DQ-COMP-01', severity: 'P1_WARN', owner_role: 'accountant', exclude_from_kpi: false }),
    issue({ id: 'a2', rule_id: 'DQ-COMP-02', severity: 'P0_BLOCKER', owner_role: 'accountant' }),
    issue({ id: 'o1', rule_id: 'DQ-FRESH-01', severity: 'P2_INFO', owner_role: 'officer', exclude_from_kpi: false }),
    issue({ id: 'x1', htx_profile_id: 'htx-other' }),
    issue({ id: 'c1', status: 'RESOLVED', exclude_from_kpi: false, resolved_at: new Date('2026-12-04T05:00:00Z'), resolved_by_id: 'u-9', resolution_note: 'closed earlier by hand' }),
  )
})
afterAll(() => { if (before === undefined) delete process.env.DXOS_METRIC_SHADOW; else process.env.DXOS_METRIC_SHADOW = before })

describe('with the shadow flag off, all three routes answer 404 to everyone, before the session and before any read', () => {
  it.each(['unset', '0', 'false', ''])('flag %p', async (value) => {
    if (value === 'unset') delete process.env.DXOS_METRIC_SHADOW
    else process.env.DXOS_METRIC_SHADOW = value
    signIn('manager')
    expect((await get()).status).toBe(404)
    expect((await ack('m1')).status).toBe(404)
    expect((await close('m1', { outcome: 'RESOLVED', note: NOTE })).status).toBe(404)
    expect(requireTenant).not.toHaveBeenCalled()
    expect(mockStore.find((i) => i.id === 'm1')!.status).toBe('OPEN')
  })
})

describe('the role is checked before the query or the body', () => {
  it('answers a farmer 403 on every route even with a bad query or body, and the flag still comes first', async () => {
    signIn('farmer')
    expect((await get('?limit=abc&status=nope')).status).toBe(403)
    expect((await close('m1', { outcome: 'FIXED', note: 'x' })).status).toBe(403)
    expect((await ack('m1')).status).toBe(403)
    expect(mockStore.find((i) => i.id === 'm1')!.status).toBe('OPEN')
    delete process.env.DXOS_METRIC_SHADOW
    expect((await get('?limit=abc')).status).toBe(404)
    expect((await close('m1', { outcome: 'FIXED', note: 'x' })).status).toBe(404)
  })

  it('still answers a staff role 400 for a bad query or body', async () => {
    signIn('accountant')
    expect((await get('?limit=abc')).status).toBe(400)
    expect((await close('a1', { outcome: 'FIXED', note: 'x' })).status).toBe(400)
  })
})

describe('GET /api/data-quality/issues', () => {
  it('shows the manager every open item of the cooperative and none of another cooperative, with the user ids', async () => {
    signIn('manager')
    const res = await get()
    expect(res.status).toBe(200)
    const { data } = await res.json()
    expect(data.items.map((i: { id: string }) => i.id).sort()).toEqual(['a1', 'a2', 'm1', 'o1'])
    expect(data.next_cursor).toBeNull()
    const first = data.items.find((i: { id: string }) => i.id === 'm1')
    expect(first).toEqual({
      id: 'm1', rule_id: 'DQ-VAL-06', severity: 'P0_BLOCKER', dimension: 'validity', source_table: 'core.metric_observations', source_record_id: 'rec-m1', status: 'OPEN',
      owner_role: 'manager', exclude_from_kpi: true, data_status: 'real', detail: { source_hash: 'h1' }, detected_at: '2026-12-04T01:00:00.000Z', acknowledged_at: null,
      resolved_at: null, resolution_note: null, resolution_ref: null, acknowledged_by_id: null, resolved_by_id: null,
    })
    expect(data.items.find((i: { id: string }) => i.id === 'a1').dimension).toBe('completeness')
    expect(data.items.find((i: { id: string }) => i.id === 'o1').dimension).toBe('freshness')
  })

  it('shows an accountant only the accountant items and an officer only the officer items, without any user id', async () => {
    signIn('accountant')
    const acc = (await (await get()).json()).data.items
    expect(acc.map((i: { id: string }) => i.id).sort()).toEqual(['a1', 'a2'])
    signIn('officer')
    const off = (await (await get()).json()).data.items
    expect(off.map((i: { id: string }) => i.id)).toEqual(['o1'])
    for (const item of [...acc, ...off]) {
      expect(item).not.toHaveProperty('acknowledged_by_id')
      expect(item).not.toHaveProperty('resolved_by_id')
    }
  })

  it('refuses a farmer', async () => {
    signIn('farmer')
    expect((await get()).status).toBe(403)
  })

  it('shows a closed item only under its own status, and never another cooperative\'s under any', async () => {
    signIn('manager')
    const ids = async (status: string) => (await (await get(`?status=${status}`)).json()).data.items.map((i: { id: string }) => i.id)
    expect(await ids('OPEN')).not.toContain('c1')
    expect(await ids('ACKNOWLEDGED')).toEqual([])
    expect(await ids('RESOLVED')).toEqual(['c1'])
    expect(await ids('DISMISSED')).toEqual([])
    for (const status of ['OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'DISMISSED']) expect(await ids(status)).not.toContain('x1')
  })

  it('pages with a limit and a cursor, and takes no cooperative from the query', async () => {
    signIn('manager')
    const page1 = (await (await get('?limit=3&htx_profile_id=htx-other')).json()).data
    expect(page1.items).toHaveLength(3)
    expect(page1.items.every((i: { id: string }) => i.id !== 'x1')).toBe(true)
    expect(page1.next_cursor).toBe(page1.items[2].id)
    const page2 = (await (await get(`?limit=3&cursor=${page1.next_cursor}`)).json()).data
    expect(page2.items).toHaveLength(1)
    expect(page2.next_cursor).toBeNull()
  })

  it.each(['?status=ALL', '?status=open', '?limit=0', '?limit=101', '?limit=abc', '?cursor='])('answers 400 for %s', async (query) => {
    signIn('manager')
    expect((await get(query)).status).toBe(400)
  })
})

describe('POST /api/data-quality/issues/[id]/acknowledge', () => {
  it('lets the manager acknowledge an item of any owner, naming the manager', async () => {
    signIn('manager')
    const res = await ack('a1')
    expect(res.status).toBe(200)
    expect((await res.json()).data).toMatchObject({ id: 'a1', status: 'ACKNOWLEDGED', acknowledged_by_id: 'manager-1' })
  })

  it('lets the owner role acknowledge, and answers it without the user id', async () => {
    signIn('accountant')
    const res = await ack('a1')
    expect(res.status).toBe(200)
    const { data } = await res.json()
    expect(data.status).toBe('ACKNOWLEDGED')
    expect(data).not.toHaveProperty('acknowledged_by_id')
  })

  it('answers 404, the body of a missing id, for an item of another owner role; 403 for a farmer; and a second acknowledgement without a second write', async () => {
    signIn('officer')
    const other = await ack('a1')
    expect(other.status).toBe(404)
    expect(await other.json()).toEqual(await (await ack('nope')).json())
    signIn('farmer')
    expect((await ack('a1')).status).toBe(403)
    expect(mockCalls.acknowledge).toBe(0)
    signIn('manager')
    expect((await ack('a1')).status).toBe(200)
    expect((await ack('a1')).status).toBe(200)
    expect(mockCalls.acknowledge).toBe(1)
  })

  it('answers 409 DQ_ISSUE_CLOSED for a closed item, and 404 for another cooperative\'s id and for an id that does not exist, with the same body', async () => {
    signIn('manager')
    const closedRes = await ack('c1')
    expect(closedRes.status).toBe(409)
    expect((await closedRes.json()).error.code).toBe('DQ_ISSUE_CLOSED')
    const foreign = await ack('x1')
    const missing = await ack('nope')
    expect(foreign.status).toBe(404)
    expect(missing.status).toBe(404)
    expect(await foreign.json()).toEqual(await missing.json())
    expect(mockStore.find((i) => i.id === 'x1')!.status).toBe('OPEN')
  })
})

describe('POST /api/data-quality/issues/[id]/resolve', () => {
  it('lets the manager resolve, with the note and the reference stored, and answers the closed item', async () => {
    signIn('manager')
    const res = await close('m1', { outcome: 'RESOLVED', note: NOTE, ref: 'INC-12' })
    expect(res.status).toBe(200)
    expect((await res.json()).data).toMatchObject({ id: 'm1', status: 'RESOLVED', exclude_from_kpi: false, resolution_note: NOTE, resolution_ref: 'INC-12', resolved_by_id: 'manager-1' })
  })

  it('lets the owner role resolve or dismiss its own item, answers 404 for another role\'s item and 403 for a farmer', async () => {
    signIn('accountant')
    expect((await close('a1', { outcome: 'DISMISSED', note: NOTE })).status).toBe(200)
    const other = await close('o1', { outcome: 'RESOLVED', note: NOTE })
    expect(other.status).toBe(404)
    expect(await other.json()).toEqual(await (await close('nope', { outcome: 'RESOLVED', note: NOTE })).json())
    expect((await close('m1', { outcome: 'RESOLVED', note: NOTE })).status).toBe(404)
    signIn('farmer')
    expect((await close('a2', { outcome: 'RESOLVED', note: NOTE })).status).toBe(403)
    expect(mockCalls.resolve).toBe(1)
  })

  it('refuses a P0 dismiss by a non-manager with DQ_DISMISS_FORBIDDEN, but lets that owner resolve it, and the manager dismiss it', async () => {
    signIn('accountant')
    const res = await close('a2', { outcome: 'DISMISSED', note: NOTE })
    expect(res.status).toBe(403)
    expect((await res.json()).error.code).toBe('DQ_DISMISS_FORBIDDEN')
    expect(mockStore.find((i) => i.id === 'a2')!.status).toBe('OPEN')
    expect((await close('a2', { outcome: 'RESOLVED', note: NOTE })).status).toBe(200)
    signIn('manager')
    expect((await close('m1', { outcome: 'DISMISSED', note: NOTE })).status).toBe(200)
  })

  it('answers 400 for a note of 9 characters, a blank one, a long one, a long reference, an unknown outcome and an extra field', async () => {
    signIn('manager')
    for (const body of [
      { outcome: 'RESOLVED', note: '123456789' },
      { outcome: 'RESOLVED', note: ' '.repeat(12) },
      { outcome: 'RESOLVED', note: `   ${'a'.repeat(7)}   ` },
      { outcome: 'RESOLVED', note: 'a'.repeat(2001) },
      { outcome: 'RESOLVED', note: NOTE, ref: 'r'.repeat(201) },
      { outcome: 'FIXED', note: NOTE },
      { note: NOTE },
      { outcome: 'RESOLVED', note: NOTE, htx_profile_id: 'htx-other' },
      { outcome: 'RESOLVED', note: NOTE, resolved_by_id: 'u-1' },
    ]) expect((await close('m1', body)).status).toBe(400)
    expect(mockCalls.resolve).toBe(0)
    expect((await close('m1', { outcome: 'RESOLVED', note: 'a'.repeat(10) })).status).toBe(200)
  })

  it('answers 409 DQ_ISSUE_CLOSED for a closed item, and 404 alike for another cooperative\'s id and a missing id', async () => {
    signIn('manager')
    const closedRes = await close('c1', { outcome: 'RESOLVED', note: NOTE })
    expect(closedRes.status).toBe(409)
    expect((await closedRes.json()).error.code).toBe('DQ_ISSUE_CLOSED')
    const foreign = await close('x1', { outcome: 'RESOLVED', note: NOTE })
    const missing = await close('nope', { outcome: 'RESOLVED', note: NOTE })
    expect([foreign.status, missing.status]).toEqual([404, 404])
    expect(await foreign.json()).toEqual(await missing.json())
    expect(mockStore.find((i) => i.id === 'x1')!.status).toBe('OPEN')
  })

  it('gives one write and one 409 when two people resolve the same item at once', async () => {
    signIn('manager')
    const [a, b] = await Promise.all([close('m1', { outcome: 'RESOLVED', note: NOTE }), close('m1', { outcome: 'DISMISSED', note: NOTE })])
    expect([a.status, b.status].sort()).toEqual([200, 409])
    expect(mockCalls.resolve).toBe(1)
  })

  it('does not close anything by itself: a listing and an acknowledgement leave the item open', async () => {
    signIn('manager')
    await get()
    await ack('m1')
    expect(mockStore.find((i) => i.id === 'm1')).toMatchObject({ status: 'ACKNOWLEDGED', resolved_at: null, exclude_from_kpi: true })
  })
})
