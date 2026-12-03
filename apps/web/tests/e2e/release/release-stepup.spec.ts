// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Release Acceptance W3-27 (money step-up), run by project `release` against the release stack whose web was recreated with
// DXOS_MONEY_STEP_UP=1 (see the workflow step before it). An accountant signs in through the real Keycloak form; the spec reads the
// session cookie with the stack's AUTH_SECRET. Needs the cooperatives and TC manager of release-auth.spec.ts.
// It uses its own household (PROBE-147): release-audit-redaction.sh counts the audit rows of household 146 and must not see this one.
// NOT shown here: nobody waits 15 minutes, and test 3 uses a session whose authTime the test rewrote with the stack's own secret.
// Close and payout are covered by Jest only (a payout needs a closed period with a weigh ticket, which no release fixture has).
import { test, expect, type Page } from '@playwright/test'
import { ADMIN_USERNAME, COOPS, dropWebSession, loginAs, readSession, releasePassword, settleTemporaryPassword, ssoRelogin, withAuthTime } from './release-helpers'

test.describe.configure({ mode: 'serial' })

const ACCOUNTANT = { name: 'Ke Toan Probe 147', phone: '0900000147' }
const BANK = { bank_bin: '970436', bank_account: '1470000000147', bank_account_name: 'PROBE ACCOUNT 147' }
const FIFTEEN_MINUTES = 15 * 60

let accountant: Page
let householdId = ''
let firstAuthTime = 0

async function readBank(page: Page) {
  const res = await page.request.get(`/api/households/${householdId}/bank`)
  expect(res.status()).toBe(200)
  return ((await res.json()) as { data: { bank_account: string } | null }).data
}

test.beforeAll(async ({ browser }) => {
  const base = { baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000' }
  // The bank route is a tea-pack path; idempotent, as in release-audit.spec.ts.
  const admin = await (await browser.newContext(base)).newPage()
  await loginAs(admin, ADMIN_USERNAME, releasePassword(), 'platform_admin')
  expect((await admin.request.put(`/api/platform/htx/${COOPS.TC.code}/packs`, { data: { packs: ['tea-core'] } })).status()).toBe(200)
  await admin.context().close()

  const manager = await (await browser.newContext(base)).newPage()
  await loginAs(manager, COOPS.TC.managerPhone, releasePassword(), 'manager')
  const invite = await manager.request.post('/api/members/invite', { data: { fullName: ACCOUNTANT.name, phone: ACCOUNTANT.phone, pin: releasePassword(), role: 'accountant' } })
  expect(invite.status(), 'invite the accountant').toBe(201)
  // The invited accountant's password is temporary (W3-26); the first-login change is settled here and walked through in release-auth.spec.ts.
  await settleTemporaryPassword(ACCOUNTANT.phone)
  const created = await manager.request.post('/api/farm/households', {
    data: { household_code: 'PROBE-147', owner_name: 'Probe Household 147', phone: '0900000148', address: '147 Probe Street, Release Gate' },
  })
  expect(created.status()).toBe(201)
  householdId = ((await created.json()) as { data: { id: string } }).data.id
  await manager.context().close()
})
test.afterAll(async () => { await accountant?.context().close() })

test("the accountant's real Keycloak sign-in puts a recent auth_time number in the web session cookie", async ({ browser }) => {
  accountant = await (await browser.newContext({ baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000' })).newPage()
  const before = Math.floor(Date.now() / 1000)
  await loginAs(accountant, ACCOUNTANT.phone, releasePassword(), 'accountant')
  const authTime = (await readSession(accountant.context())).authTime
  expect(typeof authTime).toBe('number')
  firstAuthTime = authTime as number
  expect(firstAuthTime).toBeGreaterThanOrEqual(before - 60)
  expect(firstAuthTime).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 5)
})

test('a new web session made through the Keycloak SSO cookie (no password typed) keeps the first auth_time', async () => {
  const oldSession = await readSession(accountant.context())
  await dropWebSession(accountant.context())
  await expect(readSession(accountant.context())).rejects.toThrow('expected one session cookie, found 0')
  await accountant.waitForTimeout(2000)
  await ssoRelogin(accountant, 'accountant')
  const again = await readSession(accountant.context())
  // compared as a boolean so a failure never prints a token; new tokens mean a new web session and not the old cookie
  expect(again.accessToken !== oldSession.accessToken, 'Keycloak issued new tokens').toBe(true)
  expect(again.authTime).toBe(firstAuthTime)
})

test('PUT bank with a sign-in older than 15 minutes answers 401 REAUTH_REQUIRED and stores nothing', async () => {
  const sixteenMinutesAgo = Math.floor(Date.now() / 1000) - 16 * 60
  expect(Math.floor(Date.now() / 1000) - sixteenMinutesAgo).toBeGreaterThan(FIFTEEN_MINUTES)
  const before = await readBank(accountant)
  const res = await withAuthTime(accountant.context(), sixteenMinutesAgo, () => accountant.request.put(`/api/households/${householdId}/bank`, { data: BANK }))
  expect(res.status()).toBe(401)
  expect(((await res.json()) as { error: { code: string } }).error.code).toBe('REAUTH_REQUIRED')
  expect(await readBank(accountant)).toEqual(before)
})

test('after signing in again with credentials in a fresh browser, PUT bank answers 200 and the account is stored', async ({ browser }) => {
  const fresh = await (await browser.newContext({ baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000' })).newPage()
  try {
    await loginAs(fresh, ACCOUNTANT.phone, releasePassword(), 'accountant')
    expect((await readSession(fresh.context())).authTime as number).toBeGreaterThan(firstAuthTime)
    const res = await fresh.request.put(`/api/households/${householdId}/bank`, { data: BANK })
    expect(res.status()).toBe(200)
    expect((await readBank(fresh))?.bank_account).toBe(BANK.bank_account)
  } finally {
    await fresh.context().close()
  }
})
