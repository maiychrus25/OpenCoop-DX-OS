// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Release Acceptance W3-27 (money step-up), run by project `release` against the release stack whose web was recreated with
// DXOS_MONEY_STEP_UP=1 (see the workflow step before it). An accountant signs in through the real Keycloak form; the spec reads the
// session cookie with the stack's AUTH_SECRET. Needs the cooperatives and TC manager of release-auth.spec.ts.
// It uses its own household (PROBE-147): release-audit-redaction.sh counts the audit rows of household 146 and must not see this one.
// NOT shown here: nobody waits 15 minutes, and test 3 uses a session whose authTime the test rewrote with the stack's own secret.
// Close and payout are covered by Jest only (a payout needs a closed period with a weigh ticket, which no release fixture has).
import { test, expect, type Page } from '@playwright/test'
import { ADMIN_USERNAME, COOPS, ageSession, answerOtp, dropWebSession, loginAs, readSession, releasePassword, ssoRelogin, withAuthTime } from './release-helpers'

test.describe.configure({ mode: 'serial' })

const ACCOUNTANT = { name: 'Ke Toan Probe 147', phone: '0900000147' }
const BANK = { bank_bin: '970436', bank_account: '1470000000147', bank_account_name: 'PROBE ACCOUNT 147' }
const FIFTEEN_MINUTES = 15 * 60
const SIXTEEN_MINUTES = 16 * 60
const REAUTH_TITLE = 'Xác nhận lại danh tính'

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

// W3-28: the same money action from the screen, at desktop and at a 390 px phone. Each run ages the session in the page's own context, saves,
// reads the dialog (light, then dark: the screenshots of the open dialog), signs in again with the password and the one-time code, and comes
// back to /accountant/inputs with the three fields restored and the notice; the second save then stores the typed account.
for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`a bank save with a sign-in older than 15 minutes opens the dialog, and after a fresh sign-in the typed fields come back (${viewport.width} px)`, async () => {
    const page = accountant
    const section = page.locator('section[aria-labelledby="household-bank-title"]')
    await page.setViewportSize(viewport)
    await page.goto('/accountant/inputs')
    await page.getByLabel('Hộ', { exact: true }).fill('Probe Household 147')
    await page.getByRole('button', { name: /Probe Household 147/ }).click()
    await section.getByRole('combobox').selectOption(BANK.bank_bin)
    await section.getByLabel('Số tài khoản', { exact: true }).fill(BANK.bank_account)
    await section.getByLabel('Tên chủ tài khoản', { exact: true }).fill(BANK.bank_account_name)

    await ageSession(page.context(), Math.floor(Date.now() / 1000) - SIXTEEN_MINUTES)
    await section.getByRole('button', { name: 'Lưu tài khoản' }).click()
    const dialog = page.getByRole('dialog', { name: REAUTH_TITLE })
    await expect(dialog).toBeVisible()
    await expect(section.getByLabel('Số tài khoản', { exact: true })).toHaveValue(BANK.bank_account)
    if (viewport.width === 390) {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow, 'no page-level horizontal overflow with the dialog open').toBeLessThanOrEqual(0)
    }
    await page.screenshot({ path: test.info().outputPath(`reauth-${viewport.width}-light.png`) })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.screenshot({ path: test.info().outputPath(`reauth-${viewport.width}-dark.png`) })
    await page.emulateMedia({ colorScheme: 'light' })

    await dialog.getByRole('button', { name: 'Đăng nhập lại' }).click()
    await page.locator('#username').fill(ACCOUNTANT.phone)
    await page.locator('#password').fill(releasePassword())
    await page.locator('#kc-login').click()
    await answerOtp(page, ACCOUNTANT.phone)
    await page.waitForURL((url) => url.origin === new URL(process.env.E2E_BASE_URL ?? 'http://localhost:3000').origin && url.pathname === '/accountant/inputs')

    await expect(section.getByText('Đã xác nhận lại.')).toBeVisible()
    await expect(section.getByRole('combobox')).toHaveValue(BANK.bank_bin)
    await expect(section.getByLabel('Số tài khoản', { exact: true })).toHaveValue(BANK.bank_account)
    await expect(section.getByLabel('Tên chủ tài khoản', { exact: true })).toHaveValue(BANK.bank_account_name)
    await section.getByRole('button', { name: 'Lưu tài khoản' }).click()
    await expect(section.getByRole('status')).toContainText('Đã lưu:')
    expect((await readBank(page))?.bank_account).toBe(BANK.bank_account)
  })
}
