/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with every migration applied, and only when DATA_SUBJECT_REQUEST_TEST_DATABASE_URL is set:
//   DATA_SUBJECT_REQUEST_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/data-subject-requests-postgres.integration.test.ts
// It never runs in the normal suite, which has no database.
// Its rows are permanent: a request and a legal hold cannot be deleted, so every run leaves its cooperatives behind. Use a throwaway database.

export {}

const url = process.env.DATA_SUBJECT_REQUEST_TEST_DATABASE_URL
// The suite writes rows: it runs only against a database on this machine.
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('DATA_SUBJECT_REQUEST_TEST_DATABASE_URL must point at 127.0.0.1 or localhost: this suite writes rows')
}
const maybe = url ? describe : describe.skip

const COLUMNS = [
  'created_at', 'decided_at', 'decided_by', 'htx_profile_id', 'id', 'identity_check', 'kind', 'legal_hold_id', 'received_via', 'refusal_reason',
  'requested_by', 'status', 'subject_id', 'subject_type', 'verified_at', 'verified_by',
]

maybe('the data-subject request register on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let repo: import('@/infrastructure/db/governance/PrismaDataSubjectRequestRepository').PrismaDataSubjectRequestRepository
  let holds: import('@/infrastructure/db/governance/PrismaLegalHoldRepository').PrismaLegalHoldRepository

  const run = String(Date.now())
  let seq = 0
  type Coop = { id: string; code: string }
  const coops: Record<string, Coop> = {}

  const makeCoop = async (tag: string): Promise<Coop> => {
    const code = `DS${tag}${run.slice(-5)}${++seq}`
    const row = await prisma.htxProfile.create({ data: { name: `HTX ${code}`, address: 'x', crop_types: [], htx_code: code } })
    return { id: row.id, code }
  }
  const makeHousehold = async (coop: Coop) =>
    (await prisma.household.create({ data: { name: `Ho ${++seq}`, phone: `09${run.slice(-6)}${String(seq).padStart(2, '0')}`, htx_profile_id: coop.id } })).id
  const record = (coop: Coop, subjectId: string, kind: 'access' | 'export' | 'rectify' | 'delete' = 'access', by = 'mgr-1') =>
    repo.record({ htxId: coop.id, htxCode: coop.code, kind, subjectType: 'household', subjectId, receivedVia: 'in_person', requestedBy: by })
  const verify = (coop: Coop, id: string, by = 'mgr-1') => repo.verify({ htxId: coop.id, id, identityCheck: 'known_in_person', verifiedBy: by })
  const decide = (coop: Coop, id: string, outcome: 'fulfilled' | 'refused' = 'fulfilled', by = 'mgr-1') =>
    repo.decide({ htxId: coop.id, id, outcome, refusalReason: outcome === 'refused' ? 'identity_not_verified' : undefined, decidedBy: by })
  const rowOf = (id: string) => prisma.dataSubjectRequest.findUniqueOrThrow({ where: { id } })

  beforeAll(async () => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    const { PrismaDataSubjectRequestRepository } = require('@/infrastructure/db/governance/PrismaDataSubjectRequestRepository')
    const { PrismaLegalHoldRepository } = require('@/infrastructure/db/governance/PrismaLegalHoldRepository')
    repo = new PrismaDataSubjectRequestRepository(prisma)
    holds = new PrismaLegalHoldRepository(prisma)
    coops.a = await makeCoop('A')
    coops.b = await makeCoop('B')
  })

  afterAll(async () => { await prisma.$disconnect() })

  it('cooperative A cannot record for, read, verify or decide anything of cooperative B', async () => {
    const a = coops.a
    const b = coops.b
    const hhB = await makeHousehold(b)
    // Recording for B's household as A looks like an unknown id.
    await expect(record(a, hhB)).rejects.toMatchObject({ name: 'NotFoundError' })
    const mine = await record(b, hhB)
    const page = await repo.list({ htxId: a.id, limit: 50 })
    expect(page.items.map((i) => i.id)).not.toContain(mine.id)
    // A cursor taken from B's list is refused in A.
    await expect(repo.list({ htxId: a.id, limit: 50, cursor: mine.id })).rejects.toMatchObject({ code: 'DSR_CURSOR_INVALID' })
    await expect(verify(a, mine.id)).rejects.toMatchObject({ name: 'NotFoundError' })
    await expect(decide(a, mine.id, 'refused')).rejects.toMatchObject({ name: 'NotFoundError' })
    expect((await rowOf(mine.id)).status).toBe('received')
  })

  it('a member user and a chat customer must belong to this cooperative too', async () => {
    const a = coops.a
    const b = coops.b
    await prisma.htxMembership.create({ data: { keycloak_user_id: `u-${run}-${++seq}`, htx_profile_id: b.id, roles: ['farmer'] } })
    const member = (await prisma.htxMembership.findFirstOrThrow({ where: { htx_profile_id: b.id } })).keycloak_user_id
    await expect(repo.record({ htxId: a.id, htxCode: a.code, kind: 'access', subjectType: 'member_user', subjectId: member, receivedVia: 'online', requestedBy: 'mgr-1' }))
      .rejects.toMatchObject({ name: 'NotFoundError' })
    await expect(repo.record({ htxId: b.id, htxCode: b.code, kind: 'access', subjectType: 'member_user', subjectId: member, receivedVia: 'online', requestedBy: 'mgr-1' }))
      .resolves.toMatchObject({ status: 'received' })
    const [session] = await prisma.$queryRaw<{ id: string }[]>`
      INSERT INTO platform.chat_sessions (htx_code, channel, external_user_id, workflow_kind, status)
      VALUES (${b.code}, 'telegram', ${String(3_000_000_000 + ++seq)}, 'sales', 'open') RETURNING id::text AS id`
    await expect(repo.record({ htxId: a.id, htxCode: a.code, kind: 'delete', subjectType: 'chat_customer', subjectId: session.id, receivedVia: 'online', requestedBy: 'mgr-1' }))
      .rejects.toMatchObject({ name: 'NotFoundError' })
    await expect(repo.record({ htxId: b.id, htxCode: b.code, kind: 'delete', subjectType: 'chat_customer', subjectId: session.id, receivedVia: 'online', requestedBy: 'mgr-1' }))
      .resolves.toMatchObject({ subject_type: 'chat_customer' })
  })

  it('one open request of a kind per subject, and a new one is allowed once the first is closed', async () => {
    const a = coops.a
    const hh = await makeHousehold(a)
    const first = await record(a, hh, 'export')
    await expect(record(a, hh, 'export')).rejects.toMatchObject({ code: 'DSR_DUPLICATE_OPEN' })
    // Another kind of the same subject is a different request.
    await expect(record(a, hh, 'rectify')).resolves.toMatchObject({ status: 'received' })
    // Two managers at once: one wins, one gets the conflict (the partial unique index).
    const hh2 = await makeHousehold(a)
    const both = await Promise.allSettled([record(a, hh2, 'access'), record(a, hh2, 'access')])
    expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(both.filter((r) => r.status === 'rejected' && (r.reason as { code?: string }).code === 'DSR_DUPLICATE_OPEN')).toHaveLength(1)
    await decide(a, first.id, 'refused')
    await expect(record(a, hh, 'export')).resolves.toMatchObject({ status: 'received' })
  })

  it('the repository walks the allowed path and stores who did each step', async () => {
    const a = coops.a
    const hh = await makeHousehold(a)
    const created = await record(a, hh, 'access', 'mgr-r')
    const verified = await verify(a, created.id, 'mgr-v')
    expect(verified).toMatchObject({ status: 'verified', identity_check: 'known_in_person', verified_by: 'mgr-v' })
    const { request, onHold } = await decide(a, created.id, 'fulfilled', 'mgr-d')
    expect(onHold).toBe(false)
    expect(request).toMatchObject({ status: 'fulfilled', requested_by: 'mgr-r', verified_by: 'mgr-v', decided_by: 'mgr-d' })
    expect(request.decided_at).toBeInstanceOf(Date)
    // Final: nothing moves it again.
    await expect(decide(a, created.id, 'refused')).rejects.toMatchObject({ code: 'DSR_STATE_CONFLICT' })
    await expect(verify(a, created.id)).rejects.toMatchObject({ code: 'DSR_STATE_CONFLICT' })
  })

  it('a refusal from received needs identity_not_verified, and every refusal keeps its reason', async () => {
    const a = coops.a
    const hh = await makeHousehold(a)
    const created = await record(a, hh)
    await expect(repo.decide({ htxId: a.id, id: created.id, outcome: 'refused', refusalReason: 'duplicate_request', decidedBy: 'mgr-1' }))
      .rejects.toMatchObject({ code: 'DSR_REFUSAL_REASON_INVALID' })
    const out = await repo.decide({ htxId: a.id, id: created.id, outcome: 'refused', refusalReason: 'identity_not_verified', decidedBy: 'mgr-1' })
    expect(out.request).toMatchObject({ status: 'refused', refusal_reason: 'identity_not_verified', identity_check: null })
  })

  describe('the trigger', () => {
    const states = async (coop: Coop) => {
      const mk = async (kind: 'access' | 'delete' = 'access') => (await record(coop, await makeHousehold(coop), kind)).id
      const received = await mk()
      const verified = await mk()
      await verify(coop, verified)
      const fulfilled = await mk()
      await verify(coop, fulfilled)
      await decide(coop, fulfilled)
      const refused = await mk()
      await decide(coop, refused, 'refused')
      return { received, verified, fulfilled, refused }
    }
    const move = (id: string, set: string) => prisma.$executeRawUnsafe(`UPDATE core.data_subject_requests SET ${set} WHERE id = '${id}'`)

    it('refuses every move outside the seven, an unchanged status, and any change to a final request', async () => {
      const s = await states(coops.a)
      const decided = `decided_by = 'x', decided_at = now()`
      await expect(move(s.received, `status = 'fulfilled', ${decided}`)).rejects.toThrow(/only the listed/)
      await expect(move(s.received, `status = 'on_hold', legal_hold_id = 'x'`)).rejects.toThrow(/only the listed/)
      await expect(move(s.verified, `status = 'received', identity_check = NULL, verified_by = NULL, verified_at = NULL`)).rejects.toThrow(/only the listed/)
      await expect(move(s.verified, `status = 'verified'`)).rejects.toThrow(/only the listed/)
      await expect(move(s.fulfilled, `status = 'refused', refusal_reason = 'duplicate_request'`)).rejects.toThrow(/only the listed/)
      await expect(move(s.fulfilled, `status = 'verified', decided_by = NULL, decided_at = NULL`)).rejects.toThrow(/only the listed/)
      await expect(move(s.refused, `status = 'verified'`)).rejects.toThrow(/only the listed/)
      await expect(move(s.refused, `refusal_reason = 'handled_outside_system'`)).rejects.toThrow(/only the listed/)
      expect((await rowOf(s.received)).status).toBe('received')
      expect((await rowOf(s.fulfilled)).status).toBe('fulfilled')
    })

    it('refuses the moves out of on_hold that are not listed: to verified, to received, and on_hold to on_hold', async () => {
      const coop = await makeCoop('T')
      const hh = await makeHousehold(coop)
      const created = await record(coop, hh, 'delete')
      await verify(coop, created.id)
      await holds.placeHold({ htxId: coop.id, scopeType: 'household', scopeId: hh, reason: 'Vu viec 6', placedBy: 'mgr-1' })
      expect((await decide(coop, created.id)).onHold).toBe(true)
      const hold = (await rowOf(created.id)).legal_hold_id
      await expect(move(created.id, `status = 'verified', legal_hold_id = NULL`)).rejects.toThrow(/only the listed/)
      await expect(move(created.id, `status = 'received', legal_hold_id = NULL, identity_check = NULL, verified_by = NULL, verified_at = NULL`)).rejects.toThrow(/only the listed/)
      await expect(move(created.id, `status = 'on_hold'`)).rejects.toThrow(/only the listed/)
      expect(await rowOf(created.id)).toMatchObject({ status: 'on_hold', legal_hold_id: hold })
    })

    it('refuses a change to a column outside the transition, even inside an allowed move', async () => {
      const s = await states(coops.a)
      const decided = `decided_by = 'x', decided_at = now()`
      await expect(move(s.verified, `status = 'fulfilled', ${decided}, kind = 'delete'`)).rejects.toThrow(/only the listed/)
      await expect(move(s.verified, `status = 'fulfilled', ${decided}, requested_by = 'someone'`)).rejects.toThrow(/only the listed/)
      await expect(move(s.verified, `status = 'fulfilled', ${decided}, subject_id = 'other'`)).rejects.toThrow(/only the listed/)
      await expect(move(s.verified, `status = 'fulfilled', ${decided}, htx_profile_id = '${coops.b.id}'`)).rejects.toThrow(/only the listed/)
      await expect(move(s.verified, `status = 'fulfilled', ${decided}, identity_check = 'account_login'`)).rejects.toThrow(/only the listed/)
      await expect(move(s.verified, `status = 'fulfilled', ${decided}, verified_by = 'someone'`)).rejects.toThrow(/only the listed/)
      await expect(move(s.received, `status = 'verified', identity_check = 'account_login', verified_by = 'x', verified_at = now(), created_at = now()`)).rejects.toThrow(/only the listed/)
      await expect(move(s.received, `kind = 'delete'`)).rejects.toThrow(/only the listed/)
      expect(await rowOf(s.verified)).toMatchObject({ status: 'verified', kind: 'access', requested_by: 'mgr-1', identity_check: 'known_in_person' })
    })

    it('refuses DELETE and TRUNCATE, and a cooperative with requests cannot be deleted', async () => {
      const s = await states(coops.a)
      await expect(prisma.$executeRawUnsafe(`DELETE FROM core.data_subject_requests WHERE id = '${s.received}'`)).rejects.toThrow(/never deleted/)
      await expect(prisma.$executeRawUnsafe('TRUNCATE core.data_subject_requests')).rejects.toThrow(/never deleted/)
      await expect(prisma.$executeRawUnsafe(`DELETE FROM core.htx_profiles WHERE id = '${coops.a.id}'`)).rejects.toThrow(/data_subject_requests_htx_profile_id_fkey|violates/)
      await expect(prisma.dataSubjectRequest.findUnique({ where: { id: s.received } })).resolves.not.toBeNull()
    })

    it('the CHECKs refuse codes outside the lists, free text in a code column, and half-filled rows', async () => {
      const insert = (over: Record<string, unknown>) =>
        prisma.dataSubjectRequest.create({ data: { htx_profile_id: coops.a.id, kind: 'access', subject_type: 'household', subject_id: `x-${++seq}`, received_via: 'phone', requested_by: 'm', ...over } as never })
      await expect(insert({ kind: 'erase' })).rejects.toThrow(/dsr_kind_check/)
      await expect(insert({ subject_type: 'farm' })).rejects.toThrow(/dsr_subject_type_check/)
      await expect(insert({ received_via: 'a long sentence typed by a person' })).rejects.toThrow(/dsr_received_via_check/)
      await expect(insert({ status: 'closed' })).rejects.toThrow(/dsr_status_check/)
      await expect(insert({ subject_id: '' })).rejects.toThrow(/dsr_subject_id_check/)
      await expect(insert({ identity_check: 'account_login' })).rejects.toThrow(/dsr_received_unverified_check|dsr_verification_trio_check/)
      await expect(insert({ status: 'refused' })).rejects.toThrow(/dsr_decision_pair_check|dsr_refusal_reason_status_check/)
      await expect(insert({ refusal_reason: 'duplicate_request' })).rejects.toThrow(/dsr_refusal_reason_status_check/)
      await expect(insert({ status: 'on_hold' })).rejects.toThrow(/dsr_legal_hold_status_check|dsr_verified_needs_identity_check/)
      await expect(insert({ status: 'verified' })).rejects.toThrow(/dsr_verified_needs_identity_check/)
      await expect(insert({ decided_by: 'm' })).rejects.toThrow(/dsr_decision_pair_check/)
    })
  })

  describe('a delete request and the legal hold', () => {
    const readyDelete = async (coop: Coop, hh: string) => {
      const created = await record(coop, hh, 'delete')
      await verify(coop, created.id)
      return created.id
    }

    it('under a household hold it goes on_hold, stays so, and after the release it can be fulfilled', async () => {
      const coop = await makeCoop('H')
      const hh = await makeHousehold(coop)
      const id = await readyDelete(coop, hh)
      const hold = await holds.placeHold({ htxId: coop.id, scopeType: 'household', scopeId: hh, reason: 'Vu viec 1', placedBy: 'mgr-1' })
      const first = await decide(coop, id)
      expect(first).toMatchObject({ onHold: true, request: { status: 'on_hold' } })
      expect((await rowOf(id)).legal_hold_id).toBe(hold.id)
      // Asked again while held: still on_hold, nothing written.
      const again = await decide(coop, id)
      expect(again.onHold).toBe(true)
      await holds.releaseHold({ id: hold.id, htxId: coop.id, releasedBy: 'mgr-2' })
      const done = await decide(coop, id)
      expect(done).toMatchObject({ onHold: false, request: { status: 'fulfilled' } })
      expect((await rowOf(id)).legal_hold_id).toBeNull()
    })

    it('under a whole-cooperative hold it goes on_hold, and a hold on another household does not matter', async () => {
      const coop = await makeCoop('W')
      const hh = await makeHousehold(coop)
      const other = await makeHousehold(coop)
      await holds.placeHold({ htxId: coop.id, scopeType: 'household', scopeId: other, reason: 'Vu viec 2', placedBy: 'mgr-1' })
      const free = await readyDelete(coop, hh)
      expect(await decide(coop, free)).toMatchObject({ onHold: false, request: { status: 'fulfilled' } })
      const hh3 = await makeHousehold(coop)
      const held = await readyDelete(coop, hh3)
      const wide = await holds.placeHold({ htxId: coop.id, scopeType: 'htx', scopeId: '*', reason: 'Vu viec 3', placedBy: 'mgr-1' })
      expect(await decide(coop, held)).toMatchObject({ onHold: true, request: { status: 'on_hold' } })
      // A member user has no finer scope than the whole cooperative.
      await prisma.htxMembership.create({ data: { keycloak_user_id: `um-${run}-${++seq}`, htx_profile_id: coop.id, roles: ['farmer'] } })
      const member = (await prisma.htxMembership.findFirstOrThrow({ where: { htx_profile_id: coop.id } })).keycloak_user_id
      const m = await repo.record({ htxId: coop.id, htxCode: coop.code, kind: 'delete', subjectType: 'member_user', subjectId: member, receivedVia: 'written', requestedBy: 'mgr-1' })
      await verify(coop, m.id)
      expect(await decide(coop, m.id)).toMatchObject({ onHold: true })
      await holds.releaseHold({ id: wide.id, htxId: coop.id, releasedBy: 'mgr-2' })
      expect(await decide(coop, held)).toMatchObject({ onHold: false, request: { status: 'fulfilled' } })
    })

    it('an access request never reads a hold, and a hold of another cooperative never blocks', async () => {
      const coop = await makeCoop('N')
      const hh = await makeHousehold(coop)
      await holds.placeHold({ htxId: coops.b.id, scopeType: 'htx', scopeId: '*', reason: 'Vu viec 4', placedBy: 'mgr-1' })
      const created = await record(coop, hh, 'delete')
      await verify(coop, created.id)
      expect(await decide(coop, created.id)).toMatchObject({ onHold: false })
      const hh2 = await makeHousehold(coop)
      await holds.placeHold({ htxId: coop.id, scopeType: 'household', scopeId: hh2, reason: 'Vu viec 5', placedBy: 'mgr-1' })
      const access = await record(coop, hh2, 'access')
      await verify(coop, access.id)
      expect(await decide(coop, access.id)).toMatchObject({ onHold: false, request: { status: 'fulfilled' } })
    })
  })

  it('two concurrent decisions give one winner and one conflict', async () => {
    const a = coops.a
    const hh = await makeHousehold(a)
    const created = await record(a, hh)
    await verify(a, created.id)
    const results = await Promise.allSettled([decide(a, created.id, 'fulfilled', 'mgr-1'), decide(a, created.id, 'refused', 'mgr-2')])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const lost = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[]
    expect(lost).toHaveLength(1)
    expect(lost[0].reason).toMatchObject({ code: 'DSR_STATE_CONFLICT' })
    expect(['fulfilled', 'refused']).toContain((await rowOf(created.id)).status)
  })

  it('every change has its audit event, and the event holds only ids and codes', async () => {
    const a = coops.a
    const hh = await makeHousehold(a)
    const created = await record(a, hh, 'access', 'mgr-audit')
    await verify(a, created.id, 'mgr-audit')
    await decide(a, created.id, 'fulfilled', 'mgr-audit')
    const events = await prisma.$queryRaw<{ op: string; actor: string; old_data: Record<string, unknown> | null; new_data: Record<string, unknown> }[]>`
      SELECT op, actor, old_data, new_data FROM audit.events WHERE table_name = 'data_subject_requests' AND row_id = ${created.id} ORDER BY id`
    expect(events.map((e) => e.op)).toEqual(['INSERT', 'UPDATE', 'UPDATE'])
    expect(events.map((e) => e.actor)).toEqual(['user:mgr-audit', 'user:mgr-audit', 'user:mgr-audit'])
    for (const e of events) expect(Object.keys(e.new_data).sort()).toEqual(COLUMNS)
    expect(events[2].new_data).toMatchObject({ status: 'fulfilled', decided_by: 'mgr-audit', identity_check: 'known_in_person' })
    const text = JSON.stringify(events)
    // The household's own name and phone are not in the register's events.
    const household = await prisma.household.findUniqueOrThrow({ where: { id: hh } })
    expect(text).not.toContain(household.name)
    expect(text).not.toContain(household.phone)
  })
})
