/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with every migration applied, and only when STEP_UP_TEST_DATABASE_URL is set:
//   STEP_UP_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/money-step-up-postgres.integration.test.ts
// It never runs in the normal suite, which has no database. Only the session (`@/auth`) is mocked; the route handlers,
// the tenant lookup, the use cases and the repositories are the real ones.

export {} // a module of its own: `url` and `maybe` do not clash with the other suites

const url = process.env.STEP_UP_TEST_DATABASE_URL
if (url && !/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error('STEP_UP_TEST_DATABASE_URL must point at 127.0.0.1 or localhost: this suite writes rows')
const maybe = url ? describe : describe.skip

const session: { current: unknown } = { current: null }
jest.mock('@/auth', () => ({ auth: async () => session.current }))

maybe('money routes under the step-up switch, on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let adjust: typeof import('@/app/api/ledger/adjustments/route').POST
  let pay: typeof import('@/app/api/sales/orders/[id]/payments/route').POST

  const run = String(Date.now())
  let htxId = ''
  let householdId = ''
  let orderId = ''
  const nowSeconds = () => Math.floor(Date.now() / 1000)
  const signIn = (authTime: number | undefined) => {
    session.current = { user: { id: 'mgr-1', role: 'manager', htxCode: `S${run.slice(-5)}`, name: 'Quản lý' }, authTime }
  }
  const post = (data: unknown) => new Request('http://localhost/x', { method: 'POST', body: JSON.stringify(data) })
  const adjustCall = () => adjust(post({ household_id: householdId, amount_vnd: '-9000', reason: 'Sửa số dư sai' }), {} as never)
  const payCall = () => pay(post({ amount_vnd: '500000', method: 'CASH' }), { params: Promise.resolve({ id: orderId }) } as never)
  const ledgerRows = () => prisma.memberLedgerEntry.count({ where: { household_id: householdId } })
  const paymentRows = () => prisma.salesPayment.count({ where: { order_id: orderId } })

  beforeAll(async () => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    ;({ POST: adjust } = require('@/app/api/ledger/adjustments/route'))
    ;({ POST: pay } = require('@/app/api/sales/orders/[id]/payments/route'))
    htxId = (await prisma.htxProfile.create({ data: { name: 'HTX thử', address: 'x', crop_types: [], htx_code: `S${run.slice(-5)}` } })).id
    householdId = (await prisma.household.create({ data: { name: 'Hộ A', phone: `09${run.slice(-8)}`, htx_profile_id: htxId } })).id
    orderId = (await prisma.salesOrder.create({ data: { htx_profile_id: htxId, order_no: `S${run.slice(-5)}-DH-1`, kind: 'RETAIL', ordered_on: new Date(), total_vnd: BigInt(1_000_000), created_by_id: 'mgr-1' } })).id
  })

  afterAll(async () => {
    delete process.env.DXOS_MONEY_STEP_UP
    await prisma.$disconnect()
  })

  beforeEach(() => { process.env.DXOS_MONEY_STEP_UP = '1' })

  it.each([
    ['a stale sign-in', () => nowSeconds() - 3600],
    ['no sign-in time', () => undefined],
  ])('with the switch on and %s, both routes answer 401 REAUTH_REQUIRED and write no row', async (_name, authTime) => {
    signIn(authTime())
    const [ledgerBefore, paymentsBefore] = [await ledgerRows(), await paymentRows()]
    for (const call of [adjustCall, payCall]) {
      const res = await call()
      expect(res.status).toBe(401)
      expect((await res.json()).error.code).toBe('REAUTH_REQUIRED')
    }
    expect(await ledgerRows()).toBe(ledgerBefore)
    expect(await paymentRows()).toBe(paymentsBefore)
  })

  it('with the switch on and a fresh sign-in, each route writes exactly one row', async () => {
    signIn(nowSeconds() - 30)
    const [ledgerBefore, paymentsBefore] = [await ledgerRows(), await paymentRows()]
    expect((await adjustCall()).status).toBe(201)
    expect(await ledgerRows()).toBe(ledgerBefore + 1)
    expect((await payCall()).status).toBe(201)
    expect(await paymentRows()).toBe(paymentsBefore + 1)
  })

  it('with the switch off, a stale sign-in still writes, as before', async () => {
    delete process.env.DXOS_MONEY_STEP_UP
    signIn(nowSeconds() - 86_400)
    const before = await ledgerRows()
    expect((await adjustCall()).status).toBe(201)
    expect(await ledgerRows()).toBe(before + 1)
  })
})
