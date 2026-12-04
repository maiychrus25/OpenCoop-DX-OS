// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Release Acceptance W3-27 (money step-up), run by project `release` against the release stack whose web was recreated with
// DXOS_MONEY_STEP_UP=1 (see the workflow step before it). An accountant signs in through the real Keycloak form; the spec reads the
// session cookie with the stack's AUTH_SECRET. Needs the cooperatives and TC manager of release-auth.spec.ts.
// It uses its own household (PROBE-147): release-audit-redaction.sh counts the audit rows of household 146 and must not see this one.
// NOT shown here: nobody waits 15 minutes, and test 3 uses a session whose authTime the test rewrote with the stack's own secret.
// Close and payout are covered by Jest only (a payout needs a closed period with a weigh ticket, which no release fixture has).
import { test, expect, type Page } from '@playwright/test'
import { ADMIN_USERNAME, COOPS, ageSession, answerOtp, dropWebSession, loginAs, readSession, releasePassword, settleTemporaryPassword, ssoRelogin, watchInFlight, withAuthTime } from './release-helpers'

test.describe.configure({ mode: 'serial' })

const ACCOUNTANT = { name: 'Ke Toan Probe 147', phone: '0900000147' }
const BANK = { bank_bin: '970436', bank_account: '1470000000147', bank_account_name: 'PROBE ACCOUNT 147' }
const FIFTEEN_MINUTES = 15 * 60
const SIXTEEN_MINUTES = 16 * 60
const REAUTH_TITLE = 'Xác nhận lại danh tính'
const RESUMED_NOTICE = 'Đã xác nhận lại. Anh/chị kiểm tra thông tin rồi bấm lưu lần nữa.'
const WEB_ORIGIN = new URL(process.env.E2E_BASE_URL ?? 'http://localhost:3000').origin
// W3-28 owns two empty households: no stored bank account yet, so each save is the first of its household (the audit check above reads PROBE-147 only).
const W3_28_HOUSEHOLDS = [
  { code: 'PROBE-149', phone: '0900000149', width: 1280, height: 800, account: '1470000001149', accountName: 'PROBE ACCOUNT 149' },
  { code: 'PROBE-150', phone: '0900000150', width: 390, height: 844, account: '1470000001150', accountName: 'PROBE ACCOUNT 150' },
]
const w328Ids: Record<string, string> = {}

let accountant: Page
let householdId = ''
let firstAuthTime = 0

async function readBank(page: Page, id: string) {
  const res = await page.request.get(`/api/households/${id}/bank`)
  expect(res.status()).toBe(200)
  return ((await res.json()) as { data: { bank_bin: string; bank_account: string; bank_account_name: string } | null }).data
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
  for (const probe of W3_28_HOUSEHOLDS) {
    const made = await manager.request.post('/api/farm/households', {
      data: { household_code: probe.code, owner_name: `Probe Household ${probe.code.slice(-3)}`, phone: probe.phone, address: `${probe.code} Probe Street, Release Gate` },
    })
    expect(made.status(), `create ${probe.code}`).toBe(201)
    w328Ids[probe.code] = ((await made.json()) as { data: { id: string } }).data.id
  }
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
  const before = await readBank(accountant, householdId)
  // The body is read inside the action: disposing the isolated client discards its stored responses.
  const res = await withAuthTime(accountant.context(), sixteenMinutesAgo, async (api) => {
    const response = await api.put(`/api/households/${householdId}/bank`, { data: BANK })
    return { status: response.status(), body: (await response.json()) as { error: { code: string } } }
  })
  expect(res.status).toBe(401)
  expect(res.body.error.code).toBe('REAUTH_REQUIRED')
  expect(await readBank(accountant, householdId)).toEqual(before)
})

test('after signing in again with credentials in a fresh browser, PUT bank answers 200 and the account is stored', async ({ browser }) => {
  const fresh = await (await browser.newContext({ baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000' })).newPage()
  try {
    await loginAs(fresh, ACCOUNTANT.phone, releasePassword(), 'accountant')
    expect((await readSession(fresh.context())).authTime as number).toBeGreaterThan(firstAuthTime)
    const res = await fresh.request.put(`/api/households/${householdId}/bank`, { data: BANK })
    expect(res.status()).toBe(200)
    expect((await readBank(fresh, householdId))?.bank_account).toBe(BANK.bank_account)
  } finally {
    await fresh.context().close()
  }
})

// W3-28: the same money action from the screen, at desktop (1280 px) and at a 390 px phone. Each run uses an empty household, ages the session in
// the page's own context, and checks each step: the refused PUT (401 REAUTH_REQUIRED), the dialog and its layout, the screenshots (light, dark),
// the sign-in through the real Keycloak form (password and one-time code), the return to the same screen with the household and the three
// fields and the notice, no request in between, the renewed auth_time, the second save (200) and the stored values read back.
for (const probe of W3_28_HOUSEHOLDS) {
  test(`a bank save with a sign-in older than 15 minutes opens the dialog, and after a fresh sign-in the typed fields come back (${probe.width} px)`, async () => {
    test.setTimeout(180_000)
    const page = accountant
    const householdId28 = w328Ids[probe.code]
    const householdName = `Probe Household ${probe.code.slice(-3)}`
    const section = page.locator('section[aria-labelledby="household-bank-title"]')
    const puts: string[] = []
    const countPut = (request: { method(): string; url(): string }) => {
      if (request.method() === 'PUT' && request.url().endsWith(`/api/households/${householdId28}/bank`)) puts.push(request.url())
    }
    page.on('request', countPut)
    const watch = watchInFlight(page)
    try {
      await page.setViewportSize({ width: probe.width, height: probe.height })
      await page.goto('/accountant/inputs')
      await section.getByLabel('Hộ', { exact: true }).fill(householdName)
      await section.getByRole('button', { name: new RegExp(householdName) }).click()
      await section.getByRole('combobox').selectOption('970436')
      await section.getByLabel('Số tài khoản', { exact: true }).fill(probe.account)
      await section.getByLabel('Tên chủ tài khoản', { exact: true }).fill(probe.accountName)

      const agedAuthTime = Math.floor(Date.now() / 1000) - SIXTEEN_MINUTES
      await ageSession(page, agedAuthTime, watch)
      const refusedPut = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith(`/api/households/${householdId28}/bank`))
      await section.getByRole('button', { name: 'Lưu tài khoản' }).click()
      const refused = await refusedPut
      expect(refused.status()).toBe(401)
      expect(((await refused.json()) as { error: { code: string } }).error.code).toBe('REAUTH_REQUIRED')

      const dialog = page.getByRole('dialog', { name: REAUTH_TITLE })
      await expect(dialog).toBeVisible()
      await expect(section.getByLabel('Số tài khoản', { exact: true })).toHaveValue(probe.account)
      expect(puts).toHaveLength(1)
      if (probe.width === 390) {
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        expect(overflow, 'no page-level horizontal overflow with the dialog open').toBeLessThanOrEqual(0)
        const frame = await dialog.boundingBox()
        const primary = await dialog.getByRole('button', { name: 'Đăng nhập lại' }).boundingBox()
        const secondary = await dialog.getByRole('button', { name: 'Để sau' }).boundingBox()
        if (!frame || !primary || !secondary) throw new Error('the dialog or its buttons are not laid out')
        expect(primary.height).toBeGreaterThanOrEqual(44)
        expect(secondary.height).toBeGreaterThanOrEqual(44)
        expect(Math.abs(primary.width - secondary.width)).toBeLessThanOrEqual(1)
        expect(primary.width).toBeGreaterThanOrEqual(frame.width * 0.8)
        expect(primary.y + primary.height).toBeLessThanOrEqual(secondary.y)
      }
      await page.screenshot({ path: test.info().outputPath(`reauth-${probe.width}-light.png`) })
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.screenshot({ path: test.info().outputPath(`reauth-${probe.width}-dark.png`) })
      await page.emulateMedia({ colorScheme: 'light' })

      await dialog.getByRole('button', { name: 'Đăng nhập lại' }).click()
      await page.locator('#password').waitFor()
      // Keycloak may hide the username of a live SSO session and show the attempted user instead: fill the field only when it is editable.
      const username = page.locator('#username')
      if ((await username.count()) > 0 && (await username.isVisible()) && (await username.isEditable())) await username.fill(ACCOUNTANT.phone)
      else await expect(page.locator('#kc-attempted-username')).toContainText(ACCOUNTANT.phone)
      await page.locator('#password').fill(releasePassword())
      await page.locator('#kc-login').click()
      await answerOtp(page, ACCOUNTANT.phone)
      await page.waitForURL((url) => url.origin === WEB_ORIGIN && url.pathname === '/accountant/inputs')

      // Back on the same screen: the household, the three fields and the notice; the dialog is gone; no request was sent since the refusal.
      await expect(section.getByText(householdName, { exact: true })).toBeVisible()
      await expect(section.getByText(RESUMED_NOTICE, { exact: true })).toBeVisible()
      await expect(section.getByRole('combobox')).toHaveValue('970436')
      await expect(section.getByLabel('Số tài khoản', { exact: true })).toHaveValue(probe.account)
      await expect(section.getByLabel('Tên chủ tài khoản', { exact: true })).toHaveValue(probe.accountName)
      await expect(page.getByRole('dialog', { name: REAUTH_TITLE })).toHaveCount(0)
      expect(puts).toHaveLength(1)
      const renewed = (await readSession(page.context())).authTime as number
      expect(renewed, 'Keycloak renewed auth_time').toBeGreaterThan(agedAuthTime)
      expect(renewed).toBeGreaterThanOrEqual(Math.floor(Date.now() / 1000) - 120)

      // The second save is the person's click: it is sent once and stores the typed values.
      const savedPut = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith(`/api/households/${householdId28}/bank`))
      await section.getByRole('button', { name: 'Lưu tài khoản' }).click()
      expect((await savedPut).status()).toBe(200)
      expect(puts).toHaveLength(2)
      await expect(section.getByText(/^Đã lưu:/)).toBeVisible()
      const stored = await readBank(page, householdId28)
      expect(stored?.bank_bin).toBe('970436')
      expect(stored?.bank_account).toBe(probe.account)
      expect(stored?.bank_account_name).toBe(probe.accountName)
    } finally {
      page.off('request', countPut)
      watch.stop()
    }
  })
}
