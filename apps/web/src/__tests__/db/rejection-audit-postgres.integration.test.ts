/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with the init scripts and every migration applied (`bash scripts/db-integration.sh`),
// and only when REJECTION_AUDIT_TEST_DATABASE_URL is set. It drives the weighing use case through withErrorHandler (the
// route layer minus the session and tenant lookups, which have no database part here), with `@/auth` answering a manager.

export {}

const url = process.env.REJECTION_AUDIT_TEST_DATABASE_URL
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('REJECTION_AUDIT_TEST_DATABASE_URL must point at 127.0.0.1 or localhost')
}
const maybe = url ? describe : describe.skip

const run = String(Date.now())
const htxCode = `R${run.slice(-5)}`
const userId = `rej-${run}`
jest.mock('@/auth', () => ({ auth: async () => ({ user: { id: `rej-${process.env.REJECTION_RUN}`, role: 'manager', htxCode: `R${String(process.env.REJECTION_RUN).slice(-5)}` } }) }))

maybe('a refused weighing leaves one minimal audit event and no money (WP13-02)', () => {
  let prisma: import('@prisma/client').PrismaClient
  let handler: (req: Request, ctx: unknown) => Promise<Response>
  let htxId = ''
  let householdId = ''
  let parcelId = ''
  let gradeId = ''

  const counts = async () => ({
    tickets: await prisma.freshLeafTicket.count({ where: { htx_profile_id: htxId } }),
    ledger: await prisma.memberLedgerEntry.count({ where: { household_id: householdId } }),
  })
  const events = () => prisma.$queryRaw<{ op: string; actor: string; row_id: string; new_data: Record<string, unknown> }[]>`
    SELECT op, actor, row_id, new_data FROM audit.events WHERE op = 'weighing.rejected' AND actor = ${`user:${userId}`} ORDER BY id`
  const weigh = () => handler(new Request('http://localhost/api/leaf-tickets', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ household_id: householdId, parcel_id: parcelId, grade_id: gradeId, gross_kg: 12.5, deduction_pct: 0 }),
  }), {})

  beforeAll(async () => {
    process.env.DATABASE_URL = url
    process.env.REJECTION_RUN = run
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    const { withErrorHandler } = require('@/lib/api/withErrorHandler')
    const { CreateFreshLeafTicketUseCase } = require('@/application/weighing/CreateFreshLeafTicketUseCase')
    const { PrismaFreshLeafTicketRepository } = require('@/infrastructure/db/weighing/PrismaFreshLeafTicketRepository')
    const { NextResponse } = require('next/server')
    htxId = (await prisma.htxProfile.create({ data: { name: 'HTX thử', address: 'x', crop_types: [], htx_code: htxCode } })).id
    householdId = (await prisma.household.create({ data: { name: 'Hộ A', phone: `09${run.slice(-8)}`, htx_profile_id: htxId } })).id
    parcelId = (await prisma.parcel.create({ data: { parcel_code: `RP-${run}`, household_id: householdId, crop_type: 'Chè', area_ha: 1, status: 'TENDING' } })).id
    gradeId = (await prisma.leafGrade.create({ data: { htx_profile_id: htxId, name: `Loại 1 ${run}` } })).id
    await prisma.journalEntry.create({
      data: { parcel_id: parcelId, entry_date: new Date(), activity_type: 'SPRAYING', performed_by: 'Hộ A', submitted_role: 'FARMER', status: 'APPROVED',
        activities: { create: { activity_detail: 'Phun thuốc', withdrawal_days: 6, safe_harvest_date: new Date(Date.now() + 5 * 86_400_000) } } },
    })
    handler = withErrorHandler(async (request: Request) => {
      const body = await request.json()
      const actor = { userId, role: 'manager', htxProfileId: htxId, htxCode }
      return NextResponse.json({ data: await new CreateFreshLeafTicketUseCase(new PrismaFreshLeafTicketRepository()).execute(actor, body) }, { status: 201 })
    })
  })

  afterAll(async () => {
    delete process.env.DXOS_REJECTION_AUDIT
    await prisma.$disconnect()
  })

  it('with the switch off: 409, no ticket, no ledger row, no audit event', async () => {
    delete process.env.DXOS_REJECTION_AUDIT
    const before = await counts()
    const res = await weigh()
    expect(res.status).toBe(409)
    expect((await res.json()).error.code).toBe('PARCEL_IN_WITHDRAWAL')
    expect(await counts()).toEqual(before)
    expect(await events()).toHaveLength(0)
  })

  it('with the switch on: the same 409, no ticket, no ledger row, exactly one event holding the code and the parcel id', async () => {
    process.env.DXOS_REJECTION_AUDIT = '1'
    const before = await counts()
    const res = await weigh()
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(Object.keys(body.error).sort()).toEqual(['code', 'message', 'safe_from'])
    expect(await counts()).toEqual(before)
    const found = await events()
    expect(found).toHaveLength(1)
    expect(found[0].row_id).toBe(htxCode)
    expect(found[0].new_data).toEqual({ code: 'PARCEL_IN_WITHDRAWAL', status: 409, parcel_id: parcelId, role: 'manager' })
  })
})
