/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with every migration and the init scripts applied, and only when RIGHTS_NEGATIVE_TEST_DATABASE_URL is set:
//   RIGHTS_NEGATIVE_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/rights-negative-postgres.integration.test.ts
// scripts/db-integration.sh exports that variable and runs the whole directory. It never runs in the normal suite, which has no database.
// WP22-04 joined negative case: the hold guard on the delete paths, the request register and the classified export, together, in two cooperatives.
// Its rows are permanent (a legal hold and a request are never deleted): every run makes its own cooperatives with a unique code and leaves
// them and the hold of cooperative A behind. Every assertion names rows by id or reads one cooperative, never a whole table.

export {}

const url = process.env.RIGHTS_NEGATIVE_TEST_DATABASE_URL
// The suite writes rows: it runs only against a database on this machine.
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('RIGHTS_NEGATIVE_TEST_DATABASE_URL must point at 127.0.0.1 or localhost: this suite writes rows')
}
const maybe = url ? describe : describe.skip

type Side = { tag: string; id: string; code: string; hh: string; parcel: string }

maybe('WP22-04 negative cases across the hold guard, the request register and the classified export', () => {
  jest.setTimeout(30_000)
  let prisma: import('@prisma/client').PrismaClient
  let repo: import('@/infrastructure/db/governance/PrismaDataSubjectRequestRepository').PrismaDataSubjectRequestRepository
  let holds: import('@/infrastructure/db/governance/PrismaLegalHoldRepository').PrismaLegalHoldRepository
  let source: import('@/infrastructure/db/governance/PrismaSubjectExportSource').PrismaSubjectExportSource
  let audit: import('@/infrastructure/db/governance/PrismaSubjectExportAudit').PrismaSubjectExportAudit
  let ExportSubjectDataUseCase: typeof import('@/application/governance/ExportSubjectDataUseCase').ExportSubjectDataUseCase
  let DeleteJournal: typeof import('@/application/journal/DeleteJournalEntryUseCase').DeleteJournalEntryUseCase
  let DeleteParcel: typeof import('@/application/farm/DeleteParcelUseCase').DeleteParcelUseCase
  let JournalRepo: typeof import('@/infrastructure/db/journal/PrismaJournalRepository').PrismaJournalRepository
  let ParcelRepo: typeof import('@/infrastructure/db/farm/PrismaParcelRepository').PrismaParcelRepository
  let deleteHoldFor: typeof import('@/infrastructure/db/governance/held-cooperatives').deleteHoldFor

  const run = String(Date.now())
  let seq = 0
  // A is held for the whole run (the hold is never released). B is never held.
  const a: Side = { tag: 'A', id: '', code: `RNA${run.slice(-5)}`, hh: '', parcel: '' }
  const b: Side = { tag: 'B', id: '', code: `RNB${run.slice(-5)}`, hh: '', parcel: '' }
  let holdOnA = ''

  const makeHousehold = async (side: Side, name = `Ho ${side.tag} ${++seq}`) =>
    prisma.household.create({ data: { name, phone: `06${run.slice(-6)}${String(++seq).padStart(2, '0')}`, htx_profile_id: side.id } })
  const makeSide = async (side: Side) => {
    const htx = await prisma.htxProfile.create({ data: { name: `HTX ${side.code}`, address: 'x', crop_types: [], htx_code: side.code } })
    side.id = htx.id
    const hh = await makeHousehold(side)
    const parcel = await prisma.parcel.create({ data: { parcel_code: `P-${side.code}-0`, household_id: hh.id, crop_type: 'Che', area_ha: 1, status: 'TENDING' } })
    Object.assign(side, { hh: hh.id, parcel: parcel.id })
  }
  const makeEntry = (parcelId: string) =>
    prisma.journalEntry.create({ data: { parcel_id: parcelId, entry_date: new Date('2026-04-10T00:00:00Z'), activity_type: 'SPRAYING', performed_by: 'x', submitted_role: 'OFFICER', status: 'DRAFT' } })
  const makeDraftParcel = (side: Side) =>
    prisma.parcel.create({ data: { parcel_code: `P-${side.code}-${++seq}`, household_id: side.hh, crop_type: 'Che', area_ha: 1, status: 'DRAFT' } })
  const deleteEntry = (side: Side, id: string) => new DeleteJournal(new JournalRepo(), deleteHoldFor(side.id)).execute(id, 'OFFICER')
  const deleteParcelOf = (side: Side, id: string) => new DeleteParcel(new ParcelRepo(), deleteHoldFor(side.id)).execute(id)
  const entryExists = async (id: string) => (await prisma.journalEntry.findUnique({ where: { id } })) !== null
  const parcelExists = async (id: string) => (await prisma.parcel.findUnique({ where: { id } })) !== null

  const record = (side: Side, subjectId: string, kind: 'access' | 'export' | 'delete') =>
    repo.record({ htxId: side.id, htxCode: side.code, kind, subjectType: 'household', subjectId, receivedVia: 'in_person', requestedBy: 'mgr-1' })
  const verify = (side: Side, id: string) => repo.verify({ htxId: side.id, id, identityCheck: 'known_in_person', verifiedBy: 'mgr-1' })
  const decide = (side: Side, id: string) => repo.decide({ htxId: side.id, id, outcome: 'fulfilled', decidedBy: 'mgr-1' })
  const verifiedRequest = async (side: Side, subjectId: string, kind: 'access' | 'export' | 'delete') => {
    const created = await record(side, subjectId, kind)
    await verify(side, created.id)
    return created.id
  }
  const rowOf = (id: string) => prisma.dataSubjectRequest.findUniqueOrThrow({ where: { id } })
  const exportOf = (side: Side, id: string, actorId = 'mgr-exp') => new ExportSubjectDataUseCase(repo, source, audit).execute({ htxId: side.id, id, actorId })
  const eventsOf = (requestId: string) =>
    prisma.$queryRaw<{ op: string; actor: string; new_data: Record<string, unknown> }[]>`
      SELECT op, actor, new_data FROM audit.events WHERE source = 'web' AND op LIKE 'dsr.export.%' AND row_id = ${requestId} ORDER BY id`

  const switchOn = () => {
    process.env.DXOS_DATA_LIFECYCLE = 'true'
  }
  const switchOff = () => {
    delete process.env.DXOS_DATA_LIFECYCLE
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    const { PrismaDataSubjectRequestRepository } = require('@/infrastructure/db/governance/PrismaDataSubjectRequestRepository')
    const { PrismaLegalHoldRepository } = require('@/infrastructure/db/governance/PrismaLegalHoldRepository')
    const { PrismaSubjectExportSource } = require('@/infrastructure/db/governance/PrismaSubjectExportSource')
    const { PrismaSubjectExportAudit } = require('@/infrastructure/db/governance/PrismaSubjectExportAudit')
    ;({ ExportSubjectDataUseCase } = require('@/application/governance/ExportSubjectDataUseCase'))
    DeleteJournal = require('@/application/journal/DeleteJournalEntryUseCase').DeleteJournalEntryUseCase
    DeleteParcel = require('@/application/farm/DeleteParcelUseCase').DeleteParcelUseCase
    JournalRepo = require('@/infrastructure/db/journal/PrismaJournalRepository').PrismaJournalRepository
    ParcelRepo = require('@/infrastructure/db/farm/PrismaParcelRepository').PrismaParcelRepository
    ;({ deleteHoldFor } = require('@/infrastructure/db/governance/held-cooperatives'))
    repo = new PrismaDataSubjectRequestRepository(prisma)
    holds = new PrismaLegalHoldRepository(prisma)
    source = new PrismaSubjectExportSource(prisma)
    audit = new PrismaSubjectExportAudit(prisma)
    await makeSide(a)
    await makeSide(b)
    // A hold is never deleted, so this one stays: the cooperative code is unique to this run.
    holdOnA = (await holds.placeHold({ htxId: a.id, scopeType: 'htx', scopeId: '*', reason: 'Tranh chap thu', placedBy: 'u1' })).id
  })

  afterAll(async () => {
    switchOff()
    await prisma.$disconnect()
  })

  afterEach(switchOff)

  it('hold then delete: the delete request of the held cooperative goes on_hold and the journal entry and parcel are refused and kept', async () => {
    switchOn()
    const hh = await makeHousehold(a)
    const parcel = await prisma.parcel.create({ data: { parcel_code: `P-${a.code}-${++seq}`, household_id: hh.id, crop_type: 'Che', area_ha: 1, status: 'DRAFT' } })
    const entry = await makeEntry(parcel.id)
    const id = await verifiedRequest(a, hh.id, 'delete')

    const decided = await decide(a, id)
    expect(decided).toMatchObject({ onHold: true, request: { status: 'on_hold' } })
    expect((await rowOf(id)).legal_hold_id).toBe(holdOnA)

    await expect(deleteEntry(a, entry.id)).rejects.toMatchObject({ code: 'LEGAL_HOLD_ACTIVE', message: 'Dữ liệu này đang bị phong tỏa pháp lý nên chưa thể xóa.' })
    await expect(deleteParcelOf(a, parcel.id)).rejects.toMatchObject({ code: 'LEGAL_HOLD_ACTIVE' })
    expect(await entryExists(entry.id)).toBe(true)
    expect(await parcelExists(parcel.id)).toBe(true)
    // The refusal leaves the request where it was: on hold, linked to the same hold.
    expect(await rowOf(id)).toMatchObject({ status: 'on_hold', legal_hold_id: holdOnA })
  })

  it('the same delete in the cooperative without a hold goes through, and the hold of A does not reach it', async () => {
    switchOn()
    const hh = await makeHousehold(b)
    const parcel = await prisma.parcel.create({ data: { parcel_code: `P-${b.code}-${++seq}`, household_id: hh.id, crop_type: 'Che', area_ha: 1, status: 'DRAFT' } })
    const entry = await makeEntry(parcel.id)
    const id = await verifiedRequest(b, hh.id, 'delete')

    expect(await decide(b, id)).toMatchObject({ onHold: false, request: { status: 'fulfilled' } })
    expect((await rowOf(id)).legal_hold_id).toBeNull()

    await deleteEntry(b, entry.id)
    await deleteParcelOf(b, parcel.id)
    expect(await entryExists(entry.id)).toBe(false)
    expect(await parcelExists(parcel.id)).toBe(false)
    // A's hold is untouched.
    expect(await prisma.legalHold.findUniqueOrThrow({ where: { id: holdOnA } })).toMatchObject({ htx_profile_id: a.id, released_at: null })
  })

  it('cooperative B cannot read, list, verify, decide, export or release anything of cooperative A', async () => {
    const hhA = await makeHousehold(a)
    const created = await record(a, hhA.id, 'export')
    const verifiedId = await verifiedRequest(a, hhA.id, 'access')

    // Read and list.
    await expect(repo.find({ htxId: b.id, id: created.id })).rejects.toMatchObject({ name: 'NotFoundError' })
    const page = await repo.list({ htxId: b.id, limit: 50 })
    expect(page.items.map((i) => i.id)).not.toContain(created.id)
    expect(page.items.map((i) => i.id)).not.toContain(verifiedId)
    await expect(repo.list({ htxId: b.id, limit: 50, cursor: created.id })).rejects.toMatchObject({ code: 'DSR_CURSOR_INVALID' })
    // Change.
    await expect(verify(b, created.id)).rejects.toMatchObject({ name: 'NotFoundError' })
    await expect(decide(b, verifiedId)).rejects.toMatchObject({ name: 'NotFoundError' })
    // Record a request about A's household.
    await expect(record(b, hhA.id, 'delete')).rejects.toMatchObject({ name: 'NotFoundError' })
    // Export: the same not-found as for an unknown id, and no audit row for the request.
    await expect(exportOf(b, verifiedId)).rejects.toMatchObject({ name: 'NotFoundError' })
    await expect(exportOf(b, 'no-such-request')).rejects.toMatchObject({ name: 'NotFoundError' })
    expect(await eventsOf(verifiedId)).toEqual([])
    // The holds: A's hold is not seen and not released from B.
    await expect(holds.isHeld({ htxId: b.id, scopeType: 'household', scopeId: hhA.id })).resolves.toBe(false)
    await expect(holds.releaseHold({ id: holdOnA, htxId: b.id, releasedBy: 'u2' })).resolves.toBeNull()
    expect(await prisma.legalHold.findUniqueOrThrow({ where: { id: holdOnA } })).toMatchObject({ released_by: null, released_at: null })
    // A's two requests did not move.
    expect((await rowOf(created.id)).status).toBe('received')
    expect((await rowOf(verifiedId)).status).toBe('verified')
  })

  it('an export of a CONFIDENTIAL household record of A is withheld from the manager, and the audit row holds counts only', async () => {
    const name = `zqrightsname${run}`
    const hhA = await makeHousehold(a, name)
    const id = await verifiedRequest(a, hhA.id, 'access')

    const answer = await exportOf(a, id, 'mgr-rights')
    expect(answer.manifest.files).toEqual([])
    expect(answer.artifacts).toEqual({})
    expect(answer.withheld).toEqual([{ dataset: 'household', level: 'CONFIDENTIAL', count: 1 }])
    expect(JSON.stringify(answer)).not.toContain(name)
    expect(JSON.stringify(answer)).not.toContain(hhA.phone)

    const events = await eventsOf(id)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ op: 'dsr.export.completed', actor: 'user:mgr-rights' })
    expect(events[0].new_data).toMatchObject({ request_id: id, exported_total: 0, withheld_total: 1 })
    expect(JSON.stringify(events[0])).not.toContain(name)
    expect(JSON.stringify(events[0])).not.toContain(hhA.phone)
  })

  it('switch off: the same delete in the held cooperative goes through, the hold is not consulted', async () => {
    switchOff()
    const parcel = await makeDraftParcel(a)
    const entry = await makeEntry(a.parcel)
    await deleteEntry(a, entry.id)
    await deleteParcelOf(a, parcel.id)
    expect(await entryExists(entry.id)).toBe(false)
    expect(await parcelExists(parcel.id)).toBe(false)
    // The hold is still there: the switch only decides whether a delete asks.
    expect(await prisma.legalHold.findUniqueOrThrow({ where: { id: holdOnA } })).toMatchObject({ released_at: null })
  })
})
