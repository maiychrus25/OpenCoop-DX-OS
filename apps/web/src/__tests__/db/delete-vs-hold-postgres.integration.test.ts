/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with every migration and the init scripts applied, and only when LEGAL_HOLD_TEST_DATABASE_URL is set:
//   LEGAL_HOLD_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/delete-vs-hold-postgres.integration.test.ts
// scripts/db-integration.sh exports that variable and runs the whole directory. It never runs in the normal suite, which has no database.
// Its rows are permanent (a legal hold row is only ever released, never deleted): use a throwaway database.
// Every case counts the rows of ITS OWN sessions and entries (never a whole cooperative), so the order of the cases does not matter,
// except the last case, which releases the hold of cooperative A that the earlier cases rely on.

export {}

const url = process.env.LEGAL_HOLD_TEST_DATABASE_URL
// The suite writes rows: it runs only against a database on this machine.
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('LEGAL_HOLD_TEST_DATABASE_URL must point at 127.0.0.1 or localhost: this suite writes rows')
}
const maybe = url ? describe : describe.skip

jest.mock('@/lib/api/internal-agent-auth', () => ({ requireAgentCaller: jest.fn() }))

type Side = { tag: string; id: string; code: string; hh: string; parcel: string }

maybe('the delete paths against a real legal hold', () => {
  jest.setTimeout(30_000)
  type Prisma = import('@prisma/client').PrismaClient
  let prisma: Prisma
  let holds: import('@/infrastructure/db/governance/PrismaLegalHoldRepository').PrismaLegalHoldRepository
  let HoldRepository: typeof import('@/infrastructure/db/governance/PrismaLegalHoldRepository').PrismaLegalHoldRepository
  let chat: import('@/infrastructure/db/agent/PostgresChatSessionRepository').PostgresChatSessionRepository
  let DeleteJournal: typeof import('@/application/journal/DeleteJournalEntryUseCase').DeleteJournalEntryUseCase
  let DeleteParcel: typeof import('@/application/farm/DeleteParcelUseCase').DeleteParcelUseCase
  let JournalRepo: typeof import('@/infrastructure/db/journal/PrismaJournalRepository').PrismaJournalRepository
  let ParcelRepo: typeof import('@/infrastructure/db/farm/PrismaParcelRepository').PrismaParcelRepository
  let deleteHoldFor: typeof import('@/infrastructure/db/governance/held-cooperatives').deleteHoldFor
  let lockCooperativesShared: typeof import('@/infrastructure/db/governance/held-cooperatives').lockCooperativesShared
  let retention: typeof import('@/app/api/internal/agent/sessions/retention/route').POST
  let requireAgentCaller: jest.Mock

  const run = String(Date.now())
  // A is held for most cases. B is never held. C, D and E belong to the concurrency cases (one hold each, placed there).
  const sides: Record<'a' | 'b' | 'c' | 'd' | 'e', Side> = {
    a: { tag: 'A', id: '', code: `DHA${run.slice(-5)}`, hh: '', parcel: '' },
    b: { tag: 'B', id: '', code: `DHB${run.slice(-5)}`, hh: '', parcel: '' },
    c: { tag: 'C', id: '', code: `DHC${run.slice(-5)}`, hh: '', parcel: '' },
    d: { tag: 'D', id: '', code: `DHD${run.slice(-5)}`, hh: '', parcel: '' },
    e: { tag: 'E', id: '', code: `DHE${run.slice(-5)}`, hh: '', parcel: '' },
  }
  const { a, b, c, d, e } = sides
  let holdOnA = ''
  let keptUser = '' // the person whose messages of held cooperative A were kept at unlink; the last case erases them after the release
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  const makeSide = async (side: Side, phoneDigit: number) => {
    const htx = await prisma.htxProfile.create({ data: { name: `HTX ${side.tag}`, address: 'x', crop_types: [], htx_code: side.code } })
    const hh = await prisma.household.create({ data: { name: `Hộ ${side.tag}`, phone: `0${phoneDigit}${run.slice(-8)}`, htx_profile_id: htx.id } })
    const parcel = await prisma.parcel.create({ data: { parcel_code: `P-${side.tag}-${run}`, household_id: hh.id, crop_type: 'Chè', area_ha: 1, status: 'TENDING' } })
    Object.assign(side, { id: htx.id, hh: hh.id, parcel: parcel.id })
  }
  const makeEntry = (parcelId: string) =>
    prisma.journalEntry.create({ data: { parcel_id: parcelId, entry_date: new Date('2026-04-10T00:00:00Z'), activity_type: 'SPRAYING', performed_by: 'x', submitted_role: 'OFFICER', status: 'DRAFT' } })
  let parcelSeq = 0
  const makeParcel = (side: Side) =>
    prisma.parcel.create({ data: { parcel_code: `P-${side.tag}-${run}-x${++parcelSeq}`, household_id: side.hh, crop_type: 'Chè', area_ha: 1, status: 'DRAFT' } })
  const deleteEntry = (side: Side, id: string) => new DeleteJournal(new JournalRepo(), deleteHoldFor(side.id)).execute(id, 'OFFICER')
  const deleteParcelOf = (side: Side, id: string) => new DeleteParcel(new ParcelRepo(), deleteHoldFor(side.id)).execute(id)
  const entryExists = async (id: string) => (await prisma.journalEntry.findUnique({ where: { id } })) !== null
  const parcelExists = async (id: string) => (await prisma.parcel.findUnique({ where: { id } })) !== null

  // Chat rows: a session per call, `n` messages of the given age. `linkedUser` is what eraseForUser finds the sessions by.
  let sessionSeq = 0
  const makeSession = async (side: Side, linkedUser: string | null) => {
    const rows = await prisma.$queryRaw<{ id: string }[]>`
      INSERT INTO platform.chat_sessions (htx_code, channel, external_user_id, linked_user_id, workflow_kind)
      VALUES (${side.code}, 'telegram', ${`ext-${run}-${++sessionSeq}`}, ${linkedUser}, 'intake') RETURNING id::text AS id`
    return rows[0].id
  }
  const addMessages = async (sessionId: string, side: Side, n: number, daysOld: number) => {
    for (let i = 1; i <= n; i++) {
      await prisma.$executeRaw`
        INSERT INTO platform.chat_messages (session_id, htx_code, turn_index, role, content, created_at)
        VALUES (${sessionId}::uuid, ${side.code}, ${i}, 'user', 'tin nhắn thử', now() - make_interval(days => ${daysOld}::int))`
    }
  }
  const messagesOf = async (sessionId: string) =>
    (await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM platform.chat_messages WHERE session_id = ${sessionId}::uuid`)[0].n
  const callRetention = async (side: Side) => {
    requireAgentCaller.mockResolvedValue({ htxCode: side.code, roles: ['agent'] })
    return (await (await retention(new Request('http://web/retention', { method: 'POST' }), undefined)).json()).data
  }

  const switchOn = () => {
    process.env.DXOS_DATA_LIFECYCLE = 'true'
  }
  const switchOff = () => {
    delete process.env.DXOS_DATA_LIFECYCLE
  }

  /** A transaction that stays open until `release()`, after `body` ran inside it. Resolves `ready` once `body` is done. */
  const openTx = (body: (tx: import('@prisma/client').Prisma.TransactionClient) => Promise<void>) => {
    let release!: () => void
    let ready!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const readyPromise = new Promise<void>((resolve) => (ready = resolve))
    const done = prisma.$transaction(
      async (tx) => {
        await body(tx)
        ready()
        await gate
      },
      { timeout: 25_000, maxWait: 10_000 },
    )
    return { ready: readyPromise, release, done }
  }
  /** Tracks whether a promise settled, without changing its outcome. */
  const track = <T>(promise: Promise<T>) => {
    const state = { settled: false }
    const outcome = promise.then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    ).finally(() => {
      state.settled = true
    })
    return { state, outcome }
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    ;({ PrismaLegalHoldRepository: HoldRepository } = require('@/infrastructure/db/governance/PrismaLegalHoldRepository'))
    holds = new HoldRepository(prisma)
    chat = new (require('@/infrastructure/db/agent/PostgresChatSessionRepository').PostgresChatSessionRepository)()
    DeleteJournal = require('@/application/journal/DeleteJournalEntryUseCase').DeleteJournalEntryUseCase
    DeleteParcel = require('@/application/farm/DeleteParcelUseCase').DeleteParcelUseCase
    JournalRepo = require('@/infrastructure/db/journal/PrismaJournalRepository').PrismaJournalRepository
    ParcelRepo = require('@/infrastructure/db/farm/PrismaParcelRepository').PrismaParcelRepository
    ;({ deleteHoldFor, lockCooperativesShared } = require('@/infrastructure/db/governance/held-cooperatives'))
    ;({ POST: retention } = require('@/app/api/internal/agent/sessions/retention/route'))
    requireAgentCaller = require('@/lib/api/internal-agent-auth').requireAgentCaller
    await makeSide(a, 9)
    await makeSide(b, 8)
    await makeSide(c, 7)
    await makeSide(d, 6)
    await makeSide(e, 5)
    // The hold on cooperative A stays until the last case releases it.
    holdOnA = (await holds.placeHold({ htxId: a.id, scopeType: 'htx', scopeId: '*', reason: 'Tranh chấp thử', placedBy: 'u1' })).id
  })

  afterAll(async () => {
    switchOff()
    await prisma.$executeRaw`DELETE FROM platform.chat_sessions WHERE htx_code IN (${a.code}, ${b.code}, ${c.code}, ${d.code}, ${e.code})`
    await prisma.$disconnect()
  })

  afterEach(switchOff)

  it('switch off: a hold is ignored, the journal entry and the parcel of the held cooperative are deleted as always', async () => {
    const entry = await makeEntry(a.parcel)
    const extra = await makeParcel(a)
    await deleteEntry(a, entry.id)
    await deleteParcelOf(a, extra.id)
    expect(await entryExists(entry.id)).toBe(false)
    expect(await parcelExists(extra.id)).toBe(false)
  })

  it('switch on: a journal entry and a parcel of the held cooperative are refused with LEGAL_HOLD_ACTIVE and kept; the other cooperative is not affected', async () => {
    switchOn()
    const entryA = await makeEntry(a.parcel)
    const parcelA = await makeParcel(a)
    await expect(deleteEntry(a, entryA.id)).rejects.toMatchObject({ code: 'LEGAL_HOLD_ACTIVE', message: 'Dữ liệu này đang bị phong tỏa pháp lý nên chưa thể xóa.' })
    await expect(deleteParcelOf(a, parcelA.id)).rejects.toMatchObject({ code: 'LEGAL_HOLD_ACTIVE' })
    expect(await entryExists(entryA.id)).toBe(true)
    expect(await parcelExists(parcelA.id)).toBe(true)

    const entryB = await makeEntry(b.parcel)
    const parcelB = await makeParcel(b)
    await deleteEntry(b, entryB.id)
    await deleteParcelOf(b, parcelB.id)
    expect(await entryExists(entryB.id)).toBe(false)
    expect(await parcelExists(parcelB.id)).toBe(false)
  })

  it('the retention purge leaves the old messages of the held cooperative and removes those of the other one', async () => {
    const sa = await makeSession(a, null)
    const sb = await makeSession(b, null)
    await addMessages(sa, a, 2, 200)
    await addMessages(sb, b, 2, 200)
    switchOn()

    expect(await callRetention(a)).toMatchObject({ deleted: 0, held_cooperatives_skipped: 1 })
    expect(await messagesOf(sa)).toBe(2)

    // Cooperative B may hold other old messages from other cases, so the count is "at least ours", and ours are gone.
    const free = await callRetention(b)
    expect(free.held_cooperatives_skipped).toBe(0)
    expect(free.deleted).toBeGreaterThanOrEqual(2)
    expect(await messagesOf(sb)).toBe(0)
  })

  it('the repository purge itself (not only the route) leaves a held cooperative alone, whatever the route read', async () => {
    const sa = await makeSession(a, null)
    await addMessages(sa, a, 1, 200)
    switchOn()
    await expect(chat.deleteMessagesOlderThan(a.code, new Date())).resolves.toBe(0)
    expect(await messagesOf(sa)).toBe(1)
  })

  it('erase on unlink keeps the messages of the held cooperative, removes the others, and reports what it kept', async () => {
    const user = `u-erase-${run}`
    const sa = await makeSession(a, user)
    const sb = await makeSession(b, user)
    await addMessages(sa, a, 3, 1)
    await addMessages(sb, b, 2, 1)
    switchOn()
    await expect(chat.eraseForUser('telegram', { userId: user })).resolves.toEqual({ deleted: 2, keptForHold: 3 })
    expect(await messagesOf(sa)).toBe(3)
    expect(await messagesOf(sb)).toBe(0)
    // The unlink still closed the sessions of the person, held or not.
    const closed = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM platform.chat_sessions WHERE linked_user_id = ${user} AND status = 'closed'`
    expect(closed[0].n).toBe(2)
    keptUser = user
  })
  it('erase on unlink: with no hold on the person\'s cooperatives everything goes and nothing is kept', async () => {
    const user = `u-free-${run}`
    const sb = await makeSession(b, user)
    await addMessages(sb, b, 2, 1)
    switchOn()
    await expect(chat.eraseForUser('telegram', { userId: user })).resolves.toEqual({ deleted: 2, keptForHold: 0 })
    expect(await messagesOf(sb)).toBe(0)
  })

  it('switch off: erase on unlink removes the messages whatever the hold says', async () => {
    const user = `u-off-${run}`
    const sa = await makeSession(a, user)
    await addMessages(sa, a, 2, 1)
    await expect(chat.eraseForUser('telegram', { userId: user })).resolves.toEqual({ deleted: 2, keptForHold: 0 })
    expect(await messagesOf(sa)).toBe(0)
  })

  it('a hold placed while the delete waits for its lock is not slipped past: the journal delete waits, then is refused, and the row stays', async () => {
    const entry = await makeEntry(c.parcel)
    // The hold is being placed: its transaction is open (the cooperative row locked, the hold row inserted, nothing committed).
    const placing = openTx(async (tx) => {
      await new HoldRepository({ $transaction: (fn: (t: unknown) => unknown) => fn(tx) } as never).placeHold({ htxId: c.id, scopeType: 'htx', scopeId: '*', reason: 'Đặt cùng lúc', placedBy: 'u1' })
    })
    await placing.ready
    switchOn()
    const deleting = track(deleteEntry(c, entry.id))
    await sleep(600)
    expect(deleting.state.settled).toBe(false) // waiting for the cooperative lock, not deleted and not answered
    expect(await entryExists(entry.id)).toBe(true)

    placing.release()
    await placing.done
    const outcome = await deleting.outcome
    expect(outcome.ok).toBe(false)
    expect(!outcome.ok && (outcome.error as { code?: string }).code).toBe('LEGAL_HOLD_ACTIVE')
    expect(await entryExists(entry.id)).toBe(true)
  })

  it('and the other way round: a delete already past its check makes the placing of a hold wait, so the delete is complete before the hold exists', async () => {
    switchOn()
    const entry = await makeEntry(d.parcel)
    // A delete in flight: it holds the cooperative FOR SHARE, as lockAndAssertNotHeld does, and has not committed.
    const inFlight = openTx(async (tx) => {
      await lockCooperativesShared(tx, [d.code])
      await tx.journalEntry.delete({ where: { id: entry.id } })
    })
    await inFlight.ready
    const placing = track(holds.placeHold({ htxId: d.id, scopeType: 'htx', scopeId: '*', reason: 'Sau xóa', placedBy: 'u1' }))
    await sleep(600)
    expect(placing.state.settled).toBe(false)

    inFlight.release()
    await inFlight.done
    const outcome = await placing.outcome
    expect(outcome.ok).toBe(true)
    expect(await entryExists(entry.id)).toBe(false)
  })

  it('the retention purge waits for a hold being placed and then deletes nothing', async () => {
    const se = await makeSession(e, null)
    await addMessages(se, e, 2, 200)
    const placing = openTx(async (tx) => {
      await new HoldRepository({ $transaction: (fn: (t: unknown) => unknown) => fn(tx) } as never).placeHold({ htxId: e.id, scopeType: 'htx', scopeId: '*', reason: 'Đặt cùng lúc', placedBy: 'u1' })
    })
    await placing.ready
    switchOn()
    const purging = track(chat.deleteMessagesOlderThan(e.code, new Date()))
    await sleep(600)
    expect(purging.state.settled).toBe(false)
    expect(await messagesOf(se)).toBe(2)

    placing.release()
    await placing.done
    const outcome = await purging.outcome
    expect(outcome).toEqual({ ok: true, value: 0 })
    expect(await messagesOf(se)).toBe(2)
  })

  it('a released hold lets the deletes through (last case: it releases the hold of cooperative A)', async () => {
    const entry = await makeEntry(a.parcel)
    const sa = await makeSession(a, `u-rel-${run}`)
    await addMessages(sa, a, 2, 200)
    switchOn()
    await expect(deleteEntry(a, entry.id)).rejects.toMatchObject({ code: 'LEGAL_HOLD_ACTIVE' })

    const released = await holds.releaseHold({ id: holdOnA, htxId: a.id, releasedBy: 'u2' })
    expect(released?.releasedAt).not.toBeNull()

    await deleteEntry(a, entry.id)
    expect(await entryExists(entry.id)).toBe(false)
    expect((await callRetention(a)).held_cooperatives_skipped).toBe(0)
    expect(await messagesOf(sa)).toBe(0)
    // The messages kept at the earlier unlink are not erased by the release itself; the person's next erase removes them.
    await expect(chat.eraseForUser('telegram', { userId: keptUser })).resolves.toEqual({ deleted: 3, keptForHold: 0 })
  })
})
