// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Release Acceptance W3-03 (release gate matrix rows 2 and 5), run by project `release` against the booted release stack
// after the workflow has created the first platform_admin with the README kcadm steps.
// The cooperatives and accounts stay in place: later release specs log in as them (release-helpers.ts).
import { test, expect, type APIRequestContext } from '@playwright/test'
import { homeFor } from '../../../src/lib/auth/roles'
import {
  ADMIN_USERNAME, answerOtp, COOPS, GOOD_PIN_FARMER, changePasswordAtFirstLogin, enableUser, findUsers, loginAs, releasePassword, sessionCount, settleTemporaryPassword, submitLoginForm, submitNewPassword,
} from './release-helpers'

test.describe.configure({ mode: 'serial' })

const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
const WEAK_PIN_MESSAGE = 'Mã PIN quá dễ đoán, hãy chọn 6 chữ số khác'
const PIN_FORMAT_MESSAGE = 'Mã PIN phải gồm 6 chữ số'
const STAFF_SHORT_MESSAGE = 'Mật khẩu nhân viên phải có ít nhất 10 ký tự'
const STAFF_WEAK_MESSAGE = 'Mật khẩu quá dễ đoán, hãy chọn mật khẩu khác'
// The five registrations below are exactly the limit of 5 per IP and 10 minutes; a forwarded IP of their own leaves the shared bucket alone.
const REGISTER_HEADERS = { 'x-forwarded-for': '198.51.100.3' }
const htxIds: Record<string, string> = {}

async function register(request: APIRequestContext, phone: string, pin: string) {
  return request.post('/api/register', {
    headers: REGISTER_HEADERS,
    data: { fullName: 'Nong Dan Thu', phone, htxId: htxIds.TC, pin },
  })
}

test('the first platform admin created by the README steps logs in and creates both cooperatives', async ({ page }) => {
  await loginAs(page, ADMIN_USERNAME, releasePassword(), 'platform_admin')
  for (const coop of Object.values(COOPS)) {
    const res = await page.request.post('/api/platform/htx', {
      data: { htx_code: coop.code, name: coop.name, manager: { fullName: coop.managerName, phone: coop.managerPhone, pin: releasePassword() } },
    })
    expect(res.status(), `create ${coop.code}`).toBe(201)
    htxIds[coop.code] = ((await res.json()) as { data: { id: string } }).data.id
    // The manager's password is temporary (W3-26): later specs log in as this account many times, so the first-login change is settled here.
    expect((await findUsers(coop.managerPhone))[0].requiredActions, `${coop.code} manager must change the temporary password`).toContain('UPDATE_PASSWORD')
    await settleTemporaryPassword(coop.managerPhone)
  }
})

test('POST /api/register refuses weak PINs with the Vietnamese message and creates no Keycloak user', async ({ request }) => {
  expect(htxIds.TC, 'cooperative TC from the first test').toBeTruthy()
  const weak: Array<[string, string]> = [['111111', '0900000011'], ['123456', '0900000012'], ['654321', '0900000013'], ['121212', '0900000014']]
  for (const [pin, phone] of weak) {
    const res = await register(request, phone, pin)
    expect(res.status(), `PIN ${pin}`).toBe(400)
    expect(((await res.json()) as { error: { message: string } }).error.message).toBe(WEAK_PIN_MESSAGE)
    expect(await findUsers(phone), `no Keycloak user for PIN ${pin}`).toEqual([])
  }
})

test('POST /api/register accepts a good PIN and the account logs in once enabled', async ({ request, page }) => {
  const { phone, pin } = GOOD_PIN_FARMER
  const res = await register(request, phone, pin)
  // The route answers 200 with { success: true, data: { userId } } (the plan row says 201; the code is the reference).
  expect(res.status()).toBe(200)
  const users = await findUsers(phone)
  expect(users).toHaveLength(1)
  // A registration waits for approval: the account is created disabled.
  expect(users[0].enabled).toBe(false)
  await enableUser(users[0].id)
  await loginAs(page, phone, pin, 'farmer')
})

test('POST /api/members/invite refuses a farmer PIN that is not 6 digits or is weak and creates no Keycloak user', async ({ page }) => {
  await loginAs(page, COOPS.TC.managerPhone, releasePassword(), 'manager')
  const cases: Array<[string, string, string]> = [['1234567', '0900000021', PIN_FORMAT_MESSAGE], ['111111', '0900000022', WEAK_PIN_MESSAGE]]
  for (const [pin, phone, message] of cases) {
    const res = await page.request.post('/api/members/invite', { data: { fullName: 'Nong Dan Moi', phone, pin, role: 'farmer' } })
    expect(res.status(), `invite PIN ${pin}`).toBe(400)
    expect(((await res.json()) as { error: { message: string } }).error.message).toBe(message)
    expect(await findUsers(phone), `no Keycloak user for invite PIN ${pin}`).toEqual([])
  }
})

test('platform admin cannot create a manager with a weak password: 400 and no Keycloak user', async ({ page }) => {
  await loginAs(page, ADMIN_USERNAME, releasePassword(), 'platform_admin')
  const cases: Array<[string, string]> = [['123456', STAFF_SHORT_MESSAGE], ['1234567890', STAFF_WEAK_MESSAGE]]
  for (const [pin, message] of cases) {
    const res = await page.request.post('/api/platform/htx', {
      data: { htx_code: 'WK', name: 'HTX Weak Password', manager: { fullName: 'Quan Ly Yeu', phone: '0900000061', pin } },
    })
    expect(res.status(), `manager password ${pin}`).toBe(400)
    expect(((await res.json()) as { error: { code: string; message: string } }).error).toEqual({ code: 'VALIDATION_ERROR', message })
    expect(await findUsers('0900000061'), `no Keycloak user for manager password ${pin}`).toEqual([])
  }
})

test('invite refuses a weak staff password with the Vietnamese message and creates no Keycloak user', async ({ page }) => {
  await loginAs(page, COOPS.TC.managerPhone, releasePassword(), 'manager')
  const cases: Array<{ roles: string[]; pin: string; phone: string; message: string }> = [
    { roles: ['officer'], pin: '123456', phone: '0900000051', message: STAFF_SHORT_MESSAGE },
    { roles: ['accountant'], pin: 'Kx7!mQ2pZ', phone: '0900000052', message: STAFF_SHORT_MESSAGE },
    { roles: ['accountant'], pin: '1234567890', phone: '0900000053', message: STAFF_WEAK_MESSAGE },
    // A farmer who is also staff is a staff account: the 6-digit PIN is not enough.
    { roles: ['farmer', 'accountant'], pin: '482915', phone: '0900000054', message: STAFF_SHORT_MESSAGE },
  ]
  for (const { roles, pin, phone, message } of cases) {
    const res = await page.request.post('/api/members/invite', { data: { fullName: 'Nhan Vien Yeu', phone, pin, roles } })
    expect(res.status(), `invite ${roles.join('+')} with ${pin}`).toBe(400)
    expect(((await res.json()) as { error: { code: string; message: string } }).error).toEqual({ code: 'VALIDATION_ERROR', message })
    expect(await findUsers(phone), `no Keycloak user for ${roles.join('+')} with ${pin}`).toEqual([])
  }
})

test('a staff account created by invite is sent to the update-password step at its first login; a farmer PIN is not', async ({ page, browser }) => {
  await loginAs(page, COOPS.TC.managerPhone, releasePassword(), 'manager')
  const staff = { phone: '0900000041', newPassword: `${releasePassword()}-changed` }
  const farmer = { phone: '0900000042', pin: '482915' }
  const staffRes = await page.request.post('/api/members/invite', { data: { fullName: 'Can Bo Moi', phone: staff.phone, pin: releasePassword(), role: 'officer' } })
  expect(staffRes.status()).toBe(201)
  const farmerRes = await page.request.post('/api/members/invite', { data: { fullName: 'Nong Dan Moi 2', phone: farmer.phone, pin: farmer.pin, role: 'farmer' } })
  expect(farmerRes.status()).toBe(201)
  expect((await findUsers(staff.phone))[0].requiredActions).toContain('UPDATE_PASSWORD')
  expect((await findUsers(farmer.phone))[0].requiredActions ?? []).not.toContain('UPDATE_PASSWORD')

  // Staff: the temporary password opens Keycloak's update-password page, not the application.
  const staffContext = await browser.newContext({ baseURL: BASE_URL })
  try {
    const staffPage = await staffContext.newPage()
    await submitLoginForm(staffPage, staff.phone, releasePassword())
    await expect(staffPage.locator('#password-new'), 'the update-password step').toBeVisible()
    await changePasswordAtFirstLogin(staffPage, staff.newPassword, 'officer')
  } finally {
    await staffContext.close()
  }
  expect((await findUsers(staff.phone))[0].requiredActions ?? []).not.toContain('UPDATE_PASSWORD')
  // The new password is the one that works from now on.
  const again = await browser.newContext({ baseURL: BASE_URL })
  try {
    await loginAs(await again.newPage(), staff.phone, staff.newPassword, 'officer')
  } finally {
    await again.close()
  }

  // Farmer: the PIN is the farmer's own and goes straight in.
  const farmerContext = await browser.newContext({ baseURL: BASE_URL })
  try {
    await loginAs(await farmerContext.newPage(), farmer.phone, farmer.pin, 'farmer')
  } finally {
    await farmerContext.close()
  }
})

// This proves the Keycloak state of a raise (no session, UPDATE_PASSWORD, update-password page at the next login). That a web session whose Keycloak session was
// ended is then refused is proved by release-session.spec.ts ("the ended session is refused within 90 s"). The OTP half (a raise to accountant) is the last test of this file.
test('raising a farmer to officer ends the open sessions and asks for a new password at the next login', async ({ page, browser }) => {
  const farmer = { phone: '0900000042', pin: '482915' }
  const [user] = await findUsers(farmer.phone)
  expect(user, 'the farmer of the previous test').toBeTruthy()

  // The farmer is signed in with the PIN (a Keycloak session exists) when the manager raises the account.
  const farmerContext = await browser.newContext({ baseURL: BASE_URL })
  try {
    const farmerPage = await farmerContext.newPage()
    await loginAs(farmerPage, farmer.phone, farmer.pin, 'farmer')
    expect(await sessionCount(user.id), 'the farmer has a session').toBeGreaterThan(0)

    await loginAs(page, COOPS.TC.managerPhone, releasePassword(), 'manager')
    const raise = await page.request.put(`/api/members/${user.id}/roles`, { data: { roles: ['farmer', 'officer'] } })
    expect(raise.status()).toBe(200)
    expect(await sessionCount(user.id), 'the raise ended the sessions').toBe(0)
    expect((await findUsers(farmer.phone))[0].requiredActions).toContain('UPDATE_PASSWORD')
  } finally {
    await farmerContext.close()
  }

  // The next login with the old PIN goes to the update-password step before the account can act as officer.
  const next = await browser.newContext({ baseURL: BASE_URL })
  try {
    const nextPage = await next.newPage()
    await submitLoginForm(nextPage, farmer.phone, farmer.pin)
    await expect(nextPage.locator('#password-new'), 'the update-password step after the raise').toBeVisible()
  } finally {
    await next.close()
  }
})

// Keycloak 24 runs the actions stored on the user (UPDATE_PASSWORD, set by the raise) before the ones the browser flow adds to the login (CONFIGURE_TOTP, from the
// conditional OTP step of the realm), whatever their priorities: so the order is password form, new password, OTP set-up, application. Neither step can be skipped.
test('raising a farmer to accountant ends the sessions; the next login sets the new password, then sets up the OTP, and only then the accountant home opens', async ({ page, browser }) => {
  const farmer = { phone: '0900000043', pin: '482915', newPassword: `${releasePassword()}-accountant` }
  await loginAs(page, COOPS.TC.managerPhone, releasePassword(), 'manager')
  const invite = await page.request.post('/api/members/invite', { data: { fullName: 'Nong Dan Len Ke Toan', phone: farmer.phone, pin: farmer.pin, role: 'farmer' } })
  expect(invite.status()).toBe(201)
  const [user] = await findUsers(farmer.phone)

  const open = await browser.newContext({ baseURL: BASE_URL })
  try {
    await loginAs(await open.newPage(), farmer.phone, farmer.pin, 'farmer')
    expect(await sessionCount(user.id), 'the farmer has a session').toBeGreaterThan(0)
    const raise = await page.request.put(`/api/members/${user.id}/roles`, { data: { roles: ['farmer', 'accountant'] } })
    expect(raise.status()).toBe(200)
    expect(await sessionCount(user.id), 'the raise ended the sessions').toBe(0)
  } finally {
    await open.close()
  }

  const next = await browser.newContext({ baseURL: BASE_URL })
  try {
    const nextPage = await next.newPage()
    await submitLoginForm(nextPage, farmer.phone, farmer.pin)
    const away = () => expect(new URL(nextPage.url()).origin, 'the application is not reachable yet').not.toBe(new URL(BASE_URL).origin)
    // Step 1: the new password, which replaces the old PIN.
    await expect(nextPage.locator('#password-new'), 'the update-password step comes first').toBeVisible()
    away()
    await submitNewPassword(nextPage, farmer.newPassword)
    // Step 2: the OTP set-up, still before the application.
    await expect(nextPage.locator('#totp'), 'the OTP set-up follows the new password').toBeVisible()
    away()
    await answerOtp(nextPage, farmer.phone)
    await nextPage.waitForURL((url) => url.origin === new URL(BASE_URL).origin && url.pathname.startsWith(homeFor('accountant')))
  } finally {
    await next.close()
  }

  // The old PIN is dead: the form answers again on the Keycloak page, with no OTP step and no redirect to the application.
  const old = await browser.newContext({ baseURL: BASE_URL })
  try {
    const oldPage = await old.newPage()
    await submitLoginForm(oldPage, farmer.phone, farmer.pin)
    // Keycloak has answered: the form came back with its error, so the checks below read the new page and not the one just submitted.
    await expect(oldPage.locator('#input-error')).toBeVisible()
    await expect(oldPage.locator('#password')).toBeVisible()
    await expect(oldPage.locator('#otp, #totp, #password-new')).toHaveCount(0)
    expect(new URL(oldPage.url()).origin).not.toBe(new URL(BASE_URL).origin)
  } finally {
    await old.close()
  }

  // The new password plus the OTP of the account opens the accountant home.
  const again = await browser.newContext({ baseURL: BASE_URL })
  try {
    await loginAs(await again.newPage(), farmer.phone, farmer.newPassword, 'accountant')
  } finally {
    await again.close()
  }
})
