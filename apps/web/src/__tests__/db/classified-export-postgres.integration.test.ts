/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with every migration applied, and only when CLASSIFIED_EXPORT_TEST_DATABASE_URL is set:
//   CLASSIFIED_EXPORT_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/classified-export-postgres.integration.test.ts
// It never runs in the normal suite, which has no database.
// Its rows are permanent (a request cannot be deleted), so every run leaves its cooperatives behind. Use a throwaway database.

export {}

const url = process.env.CLASSIFIED_EXPORT_TEST_DATABASE_URL
// The suite writes rows: it runs only against a database on this machine.
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('CLASSIFIED_EXPORT_TEST_DATABASE_URL must point at 127.0.0.1 or localhost: this suite writes rows')
}
const maybe = url ? describe : describe.skip

maybe('the classified export of a data-subject request on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let repo: import('@/infrastructure/db/governance/PrismaDataSubjectRequestRepository').PrismaDataSubjectRequestRepository
  let source: import('@/infrastructure/db/governance/PrismaSubjectExportSource').PrismaSubjectExportSource
  let audit: import('@/infrastructure/db/governance/PrismaSubjectExportAudit').PrismaSubjectExportAudit
  let ExportSubjectDataUseCase: typeof import('@/application/governance/ExportSubjectDataUseCase').ExportSubjectDataUseCase

  const run = String(Date.now())
  let seq = 0
  type Seed = { htxId: string; code: string; householdId: string; marks: string[]; gradeId: string; itemId: string }
  const seeds: Record<string, Seed> = {}

  // One household with its tickets and advance in an existing cooperative. The open-request index allows one open request of a kind
  // per subject, so every case that records a request takes its own household.
  // Distinctive strings that appear nowhere else: a name, a phone, a bank account, an address, a ticket note and an advance note.
  const seedHousehold = async (coop: Pick<Seed, 'htxId' | 'code' | 'gradeId' | 'itemId'>, tag: string): Promise<Seed> => {
    const n = ++seq
    const marks = [`zqname${tag}${n}${run}`, `09${run.slice(-7)}${n}`, `77${run.slice(-9)}${n}`, `zqaddr${tag}${n}${run}`, `zqticketnote${tag}${n}${run}`, `zqadvancenote${tag}${n}${run}`]
    const [name, phone, account, address, ticketNote, advanceNote] = marks
    const household = await prisma.household.create({ data: { name, phone, address, bank_bin: '970415', bank_account: account, bank_account_name: name, htx_profile_id: coop.htxId } })
    const parcel = await prisma.parcel.create({ data: { parcel_code: `P-${coop.code}-${n}`, household_id: household.id, crop_type: 'Che', area_ha: 1, status: 'TENDING' } })
    for (const i of [1, 2]) {
      await prisma.freshLeafTicket.create({ data: { htx_profile_id: coop.htxId, ticket_no: `T${i}-${coop.code}-${n}`, household_id: household.id, parcel_id: parcel.id, grade_id: coop.gradeId, weighed_at: new Date('2026-11-20T02:00:00Z'), gross_kg: '10.0', deduction_pct: '0', net_kg: '10.0', price_vnd_per_kg: 9000, amount_vnd: BigInt(90000), status: 'VOIDED', void_reason: ticketNote, created_by_id: 'u1' } })
    }
    await prisma.inputAdvance.create({ data: { htx_profile_id: coop.htxId, advance_no: `VT-${coop.code}-${n}`, household_id: household.id, item_id: coop.itemId, quantity: 1, unit_price_vnd: 100000, amount_vnd: BigInt(100000), advanced_on: new Date('2026-11-20T00:00:00Z'), status: 'VOIDED', void_reason: advanceNote, created_by_id: 'u1' } })
    return { ...coop, householdId: household.id, marks }
  }
  const seedCoop = async (tag: string): Promise<Seed> => {
    const code = `CE${tag}${run.slice(-5)}${++seq}`
    const htx = await prisma.htxProfile.create({ data: { name: `HTX ${code}`, address: 'x', crop_types: [], htx_code: code } })
    const grade = await prisma.leafGrade.create({ data: { htx_profile_id: htx.id, name: 'Bup 1', sort_order: 1 } })
    const item = await prisma.inputItem.create({ data: { htx_profile_id: htx.id, name: 'Phan', unit: 'bao', unit_price_vnd: 100000, kind: 'FERTILIZER' } })
    return seedHousehold({ htxId: htx.id, code, gradeId: grade.id, itemId: item.id }, tag)
  }

  const verifiedRequest = async (seed: Seed, subjectId = seed.householdId, kind: 'access' | 'export' = 'export') => {
    const row = await prisma.dataSubjectRequest.create({ data: { htx_profile_id: seed.htxId, kind, subject_type: 'household', subject_id: subjectId, received_via: 'in_person', requested_by: 'mgr-1' } })
    await repo.verify({ htxId: seed.htxId, id: row.id, identityCheck: 'known_in_person', verifiedBy: 'mgr-1' })
    return row.id
  }
  const exportOf = (seed: Seed, id: string, actorId = 'mgr-exp') => new ExportSubjectDataUseCase(repo, source, audit).execute({ htxId: seed.htxId, id, actorId })

  // Scoped to one cooperative and one request, so other suites writing to the same database cannot move the numbers.
  const counts = async (seed: Seed, requestId: string) => {
    const [row] = await prisma.$queryRaw<Record<string, bigint>[]>`
      SELECT (SELECT count(*) FROM core.households WHERE htx_profile_id = ${seed.htxId}) AS households,
             (SELECT count(*) FROM app_tea.fresh_leaf_tickets WHERE htx_profile_id = ${seed.htxId}) AS tickets,
             (SELECT count(*) FROM app_tea.input_advances WHERE htx_profile_id = ${seed.htxId}) AS advances,
             (SELECT count(*) FROM core.data_subject_requests WHERE htx_profile_id = ${seed.htxId}) AS requests,
             (SELECT count(*) FROM audit.events WHERE row_id = ${requestId}) AS events`
    return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, Number(v)]))
  }
  const eventsOf = (requestId: string) =>
    prisma.$queryRaw<{ op: string; actor: string; new_data: Record<string, unknown> }[]>`
      SELECT op, actor, new_data FROM audit.events WHERE source = 'web' AND op LIKE 'dsr.export.%' AND row_id = ${requestId} ORDER BY id`

  beforeAll(async () => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    const { PrismaDataSubjectRequestRepository } = require('@/infrastructure/db/governance/PrismaDataSubjectRequestRepository')
    const { PrismaSubjectExportSource } = require('@/infrastructure/db/governance/PrismaSubjectExportSource')
    const { PrismaSubjectExportAudit } = require('@/infrastructure/db/governance/PrismaSubjectExportAudit')
    ;({ ExportSubjectDataUseCase } = require('@/application/governance/ExportSubjectDataUseCase'))
    repo = new PrismaDataSubjectRequestRepository(prisma)
    source = new PrismaSubjectExportSource(prisma)
    audit = new PrismaSubjectExportAudit(prisma)
    seeds.a = await seedCoop('A')
    seeds.b = await seedCoop('B')
  })

  afterAll(async () => { await prisma.$disconnect() })

  it('withholds everything of the household: no distinctive string of A or B is in the answer, the counts are A only', async () => {
    const a = await seedHousehold(seeds.a, 'A')
    const id = await verifiedRequest(a)
    const answer = await exportOf(a, id)
    const body = JSON.stringify({ data: answer })
    for (const mark of [...a.marks, ...seeds.b.marks]) expect(body).not.toContain(mark)
    expect(answer.manifest.files).toEqual([])
    expect(answer.artifacts).toEqual({})
    expect(answer.withheld).toEqual([
      { dataset: 'household', level: 'CONFIDENTIAL', count: 1 },
      { dataset: 'input_advance', level: 'CONFIDENTIAL', count: 1 },
      { dataset: 'leaf_ticket', level: 'CONFIDENTIAL', count: 2 },
    ])
  })

  it('a request of A whose subject is the household of B exports nothing and counts nothing', async () => {
    const a = seeds.a
    const id = await verifiedRequest(a, seeds.b.householdId, 'access')
    const answer = await exportOf(a, id)
    expect(answer.withheld).toEqual([])
    expect(answer.manifest.files).toEqual([])
    expect(answer.manifest.excludedCount).toBe(0)
    for (const mark of seeds.b.marks) expect(JSON.stringify(answer)).not.toContain(mark)
  })

  it('a manager of B gets the same not-found for the request of A as for an unknown id', async () => {
    const id = await verifiedRequest(await seedHousehold(seeds.a, 'A'))
    await expect(exportOf(seeds.b, id)).rejects.toMatchObject({ name: 'NotFoundError' })
    await expect(exportOf(seeds.b, 'no-such-request')).rejects.toMatchObject({ name: 'NotFoundError' })
    expect(await eventsOf(id)).toEqual([])
  })

  it('writes one audit event with the actor and the counts, no value, and changes nothing else; the request stays verified', async () => {
    const a = await seedHousehold(seeds.a, 'A')
    const id = await verifiedRequest(a)
    const before = await counts(a, id)
    await exportOf(a, id, 'mgr-audit')
    const after = await counts(a, id)
    expect({ ...after, events: after.events - before.events }).toEqual({ ...before, events: 1 })
    const events = await eventsOf(id)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ op: 'dsr.export.completed', actor: 'user:mgr-audit' })
    expect(events[0].new_data).toMatchObject({ request_id: id, actor: 'mgr-audit', code: null, exported_total: 0, withheld_total: 4 })
    expect(events[0].new_data.datasets).toEqual([
      { dataset: 'household', level: 'CONFIDENTIAL', exported: 0, withheld: 1 },
      { dataset: 'input_advance', level: 'CONFIDENTIAL', exported: 0, withheld: 1 },
      { dataset: 'leaf_ticket', level: 'CONFIDENTIAL', exported: 0, withheld: 2 },
    ])
    for (const mark of a.marks) expect(JSON.stringify(events[0])).not.toContain(mark)
    expect((await prisma.dataSubjectRequest.findUniqueOrThrow({ where: { id } })).status).toBe('verified')
  })

  it('a refusal for the state of the request is audited too, and loads nothing', async () => {
    const a = await seedHousehold(seeds.a, 'A')
    const row = await prisma.dataSubjectRequest.create({ data: { htx_profile_id: a.htxId, kind: 'rectify', subject_type: 'household', subject_id: a.householdId, received_via: 'in_person', requested_by: 'mgr-1' } })
    await expect(exportOf(a, row.id, 'mgr-refused')).rejects.toMatchObject({ code: 'DSR_STATE_CONFLICT' })
    const events = await eventsOf(row.id)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ op: 'dsr.export.refused', actor: 'user:mgr-refused' })
    expect(events[0].new_data).toMatchObject({ code: 'DSR_STATE_CONFLICT', datasets: [] })
  })

  it('the export module is really in the path: an internal record leaves with its phone masked, the confidential rows next to it do not', async () => {
    const a = await seedHousehold(seeds.a, 'A')
    const id = await verifiedRequest(a)
    const real = await source.loadHousehold({ htxId: a.htxId, subjectId: a.householdId })
    const phone = a.marks[1]
    const internal = { id: `price-${run}`, htxProfileId: a.htxId, dataset: 'daily_leaf_price', phone, fields: { note: 'ok' } }
    const mixed = { loadHousehold: async () => [...real, internal] }
    const answer = await new ExportSubjectDataUseCase(repo, mixed, audit).execute({ htxId: a.htxId, id, actorId: 'mgr-mixed' })
    expect(answer.manifest.files.map((f) => f.dataset)).toEqual(['daily_leaf_price', 'daily_leaf_price'])
    const body = JSON.stringify(answer)
    expect(body).toContain(`${'*'.repeat(phone.length - 4)}${phone.slice(-4)}`)
    for (const mark of a.marks) expect(body).not.toContain(mark)
    expect(answer.withheld.map((w) => w.dataset)).toEqual(['household', 'input_advance', 'leaf_ticket'])
  })
})
