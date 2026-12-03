// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Release Acceptance W3-03 (release gate matrix rows 2 and 5), run by project `release` against the booted release stack
// after the workflow has created the first platform_admin with the README kcadm steps.
// The cooperatives and accounts stay in place: later release specs log in as them (release-helpers.ts).
import { test, expect, type APIRequestContext } from '@playwright/test'
import { ADMIN_USERNAME, COOPS, GOOD_PIN_FARMER, enableUser, findUsers, loginAs, releasePassword } from './release-helpers'

test.describe.configure({ mode: 'serial' })

const WEAK_PIN_MESSAGE = 'Mã PIN quá dễ đoán, hãy chọn 6 chữ số khác'
const PIN_FORMAT_MESSAGE = 'Mã PIN phải gồm 6 chữ số'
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
