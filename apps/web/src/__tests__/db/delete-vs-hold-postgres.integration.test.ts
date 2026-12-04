/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with every migration and the init scripts applied, and only when LEGAL_HOLD_TEST_DATABASE_URL is set:
//   LEGAL_HOLD_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/delete-vs-hold-postgres.integration.test.ts
// scripts/db-integration.sh exports that variable and runs the whole directory. It never runs in the normal suite, which has no database.
// Its rows are permanent (a legal hold row is only ever released, never deleted): use a throwaway database.

export {}

const url = process.env.LEGAL_HOLD_TEST_DATABASE_URL
// The suite writes rows: it runs only against a database on this machine.
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('LEGAL_HOLD_TEST_DATABASE_URL must point at 127.0.0.1 or localhost: this suite writes rows')
}
const maybe = url ? describe : describe.skip

jest.mock('@/lib/api/internal-agent-auth', () => ({ requireAgentCaller: jest.fn() }))

maybe('the delete paths against a real legal hold', () => {
  type Prisma = import('@prisma/client').PrismaClient
  let prisma: Prisma
  let holds: import('@/infrastructure/db/governance/PrismaLegalHoldRepository').PrismaLegalHoldRepository
  let chat: import('@/infrastructure/db/agent/PostgresChatSessionRepository').PostgresChatSessionRepository
  let DeleteJournal: typeof import('@/application/journal/DeleteJournalEntryUseCase').DeleteJournalEntryUseCase
  let DeleteParcel: typeof import('@/application/farm/DeleteParcelUseCase').DeleteParcelUseCase
  let JournalRepo: typeof import('@/infrastructure/db/journal/PrismaJournalRepository').PrismaJournalRepository
  let ParcelRepo: typeof import('@/infrastructure/db/farm/PrismaParcelRepository').PrismaParcelRepository
  let deleteHoldFor: typeof import('@/infrastructure/db/governance/held-cooperatives').deleteHoldFor
  let retention: typeof import('@/app/api/internal/agent/sessions/retention/route').POST
  let requireAgentCaller: jest.Mock

  const run = String(Date.now())
  const a = { id: '', code: `DHA${run.slice(-5)}`, hh: '', parcel: '', holdId: '' }
  const b = { id: '', code: `DHB${run.slice(-5)}`, hh: '', parcel: '' }
  const user = `u-dh-${run}`

  const makeSide = async (side: typeof a | typeof b, tag: string, phoneDigit: number) => {
    const htx = await prisma.htxProfile.create({ data: { name: `HTX ${tag}`, address: 'x', crop_types: [], htx_code: side.code } })
    const hh = await prisma.household.create({ data: { name: `Hộ ${tag}`, phone: `0${phoneDigit}${run.slice(-8)}`, htx_profile_id: htx.id } })
    const parcel = await prisma.parcel.create({ data: { parcel_code: `P-${tag}-${run}`, household_id: hh.id, crop_type: 'Chè', area_ha: 1, status: 'TENDING' } })
    Object.assign(side, { id: htx.id, hh: hh.id, parcel: parcel.id })
  }
  const makeEntry = (parcelId: string) =>
    prisma.journalEntry.create({ data: { parcel_id: parcelId, entry_date: new Date('2026-04-10T00:00:00Z'), activity_type: 'SPRAYING', performed_by: 'x', submitted_role: 'OFFICER', status: 'DRAFT' } })
  const makeParcel = (side: typeof a | typeof b, tag: string) =>
    prisma.parcel.create({ data: { parcel_code: `P-${tag}-${run}-${Math.random().toString(36).slice(2, 7)}`, household_id: side.hh, crop_type: 'Chè', area_ha: 1, status: 'DRAFT' } })
  const deleteEntry = (side: typeof a | typeof b, id: string) => new DeleteJournal(new JournalRepo(), deleteHoldFor(side.id)).execute(id, 'OFFICER')
  const deleteParcelOf = (side: typeof a | typeof b, id: string) => new DeleteParcel(new ParcelRepo(), deleteHoldFor(side.id)).execute(id)
  const entryExists = async (id: string) => (await prisma.journalEntry.findUnique({ where: { id } })) !== null
  const parcelExists = async (id: string) => (await prisma.parcel.findUnique({ where: { id } })) !== null

  // Chat rows: a session per cooperative, `n` messages of the given age in each.
  const makeSession = async (htxCode: string, external: string, linkedUser: string | null) => {
    const rows = await prisma.$queryRaw<{ id: string }[]>`
      INSERT INTO platform.chat_sessions (htx_code, channel, external_user_id, linked_user_id, workflow_kind)
      VALUES (${htxCode}, 'telegram', ${external}, ${linkedUser}, 'intake') RETURNING id::text AS id`
    return rows[0].id
  }
  const addMessages = async (sessionId: string, htxCode: string, n: number, daysOld: number) => {
    for (let i = 1; i <= n; i++) {
      await prisma.$executeRaw`
        INSERT INTO platform.chat_messages (session_id, htx_code, turn_index, role, content, created_at)
        VALUES (${sessionId}::uuid, ${htxCode}, ${i}, 'user', 'tin nhắn thử', now() - make_interval(days => ${daysOld}))`
    }
  }
  const messageCount = async (htxCode: string) =>
    (await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM platform.chat_messages WHERE htx_code = ${htxCode}`)[0].n

  const switchOn = () => {
    process.env.DXOS_DATA_LIFECYCLE = 'true'
  }
  const switchOff = () => {
    delete process.env.DXOS_DATA_LIFECYCLE
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    const { PrismaLegalHoldRepository } = require('@/infrastructure/db/governance/PrismaLegalHoldRepository')
    holds = new PrismaLegalHoldRepository(prisma)
    chat = new (require('@/infrastructure/db/agent/PostgresChatSessionRepository').PostgresChatSessionRepository)()
    DeleteJournal = require('@/application/journal/DeleteJournalEntryUseCase').DeleteJournalEntryUseCase
    DeleteParcel = require('@/application/farm/DeleteParcelUseCase').DeleteParcelUseCase
    JournalRepo = require('@/infrastructure/db/journal/PrismaJournalRepository').PrismaJournalRepository
    ParcelRepo = require('@/infrastructure/db/farm/PrismaParcelRepository').PrismaParcelRepository
    ;({ deleteHoldFor } = require('@/infrastructure/db/governance/held-cooperatives'))
    ;({ POST: retention } = require('@/app/api/internal/agent/sessions/retention/route'))
    requireAgentCaller = require('@/lib/api/internal-agent-auth').requireAgentCaller
    await makeSide(a, 'A', 9)
    await makeSide(b, 'B', 8)
    // The hold is on cooperative A only, and stays until the last test releases it.
    a.holdId = (await holds.placeHold({ htxId: a.id, scopeType: 'htx', scopeId: '*', reason: 'Tranh chấp thử', placedBy: 'u1' })).id
  })

  afterAll(async () => {
    switchOff()
    await prisma.$executeRaw`DELETE FROM platform.chat_sessions WHERE htx_code IN (${a.code}, ${b.code})`
    await prisma.$disconnect()
  })

  afterEach(switchOff)

  it('switch off: a hold is ignored, the journal entry and the parcel of the held cooperative are deleted as always', async () => {
    const entry = await makeEntry(a.parcel)
    const extra = await makeParcel(a, 'OFF')
    await deleteEntry(a, entry.id)
    await deleteParcelOf(a, extra.id)
    expect(await entryExists(entry.id)).toBe(false)
    expect(await parcelExists(extra.id)).toBe(false)
  })

  it('switch on: a journal entry and a parcel of the held cooperative are refused with LEGAL_HOLD_ACTIVE and kept; the other cooperative is not affected', async () => {
    switchOn()
    const entryA = await makeEntry(a.parcel)
    const parcelA = await makeParcel(a, 'KEEP')
    await expect(deleteEntry(a, entryA.id)).rejects.toMatchObject({ code: 'LEGAL_HOLD_ACTIVE' })
    await expect(deleteParcelOf(a, parcelA.id)).rejects.toMatchObject({ code: 'LEGAL_HOLD_ACTIVE' })
    expect(await entryExists(entryA.id)).toBe(true)
    expect(await parcelExists(parcelA.id)).toBe(true)

    const entryB = await makeEntry(b.parcel)
    const parcelB = await makeParcel(b, 'GO')
    await deleteEntry(b, entryB.id)
    await deleteParcelOf(b, parcelB.id)
    expect(await entryExists(entryB.id)).toBe(false)
    expect(await parcelExists(parcelB.id)).toBe(false)
  })

  it('the retention purge leaves the old messages of the held cooperative and removes those of the other one', async () => {
    const sa = await makeSession(a.code, `ext-ret-a-${run}`, null)
    const sb = await makeSession(b.code, `ext-ret-b-${run}`, null)
    await addMessages(sa, a.code, 2, 200)
    await addMessages(sb, b.code, 2, 200)
    switchOn()

    requireAgentCaller.mockResolvedValue({ htxCode: a.code, roles: ['agent'] })
    const heldAnswer = await (await retention(new Request('http://web/retention', { method: 'POST' }), undefined)).json()
    expect(heldAnswer.data).toMatchObject({ deleted: 0, held_cooperatives_skipped: 1 })
    expect(await messageCount(a.code)).toBe(2)

    requireAgentCaller.mockResolvedValue({ htxCode: b.code, roles: ['agent'] })
    const freeAnswer = await (await retention(new Request('http://web/retention', { method: 'POST' }), undefined)).json()
    expect(freeAnswer.data).toMatchObject({ deleted: 2, held_cooperatives_skipped: 0 })
    expect(await messageCount(b.code)).toBe(0)
  })

  it('erase on unlink keeps the messages of the held cooperative, removes the others, and the count says what was kept', async () => {
    const sa = await makeSession(a.code, `ext-unl-a-${run}`, user)
    const sb = await makeSession(b.code, `ext-unl-b-${run}`, user)
    await addMessages(sa, a.code, 3, 1)
    await addMessages(sb, b.code, 2, 1)
    const keptBefore = await messageCount(a.code)
    switchOn()

    await expect(chat.eraseForUser('telegram', { userId: user })).resolves.toBe(2)
    expect(await messageCount(b.code)).toBe(0)
    expect(await messageCount(a.code)).toBe(keptBefore)
    await expect(chat.countHeldMessagesForUser('telegram', { userId: user })).resolves.toBe(keptBefore)
  })

  it('switch off: erase on unlink removes the messages whatever the hold says', async () => {
    const own = `${user}-off`
    const sa = await makeSession(a.code, `ext-off-a-${run}`, own)
    await addMessages(sa, a.code, 2, 1)
    const before = await messageCount(a.code)
    await expect(chat.eraseForUser('telegram', { userId: own })).resolves.toBe(2)
    expect(await messageCount(a.code)).toBe(before - 2)
    await expect(chat.countHeldMessagesForUser('telegram', { userId: own })).resolves.toBe(0)
  })

  it('a released hold lets the deletes through', async () => {
    const entry = await makeEntry(a.parcel)
    const sa = await makeSession(a.code, `ext-rel-a-${run}`, `${user}-rel`)
    await addMessages(sa, a.code, 2, 200)
    switchOn()
    await expect(deleteEntry(a, entry.id)).rejects.toMatchObject({ code: 'LEGAL_HOLD_ACTIVE' })

    const released = await holds.releaseHold({ id: a.holdId, htxId: a.id, releasedBy: 'u2' })
    expect(released?.releasedAt).not.toBeNull()

    await deleteEntry(a, entry.id)
    expect(await entryExists(entry.id)).toBe(false)
    requireAgentCaller.mockResolvedValue({ htxCode: a.code, roles: ['agent'] })
    const answer = await (await retention(new Request('http://web/retention', { method: 'POST' }), undefined)).json()
    expect(answer.data.held_cooperatives_skipped).toBe(0)
    expect(answer.data.deleted).toBeGreaterThanOrEqual(2)
    await expect(chat.eraseForUser('telegram', { userId: user })).resolves.toBeGreaterThanOrEqual(3)
  })
})
