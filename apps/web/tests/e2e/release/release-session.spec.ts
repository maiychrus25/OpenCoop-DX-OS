// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Release Acceptance W3-05 (release gate matrix row 15), run by project `release` against the booted release stack.
// Needs the cooperatives and the TC manager of release-auth.spec.ts AND the two staff tasks of platform/tests/fixtures/release-staff-tasks.sql
// (no web route creates a staff task), which the workflow loads before this spec runs (last of the release specs).
// The accounts, the announcement notifications and the two fixture tasks stay in place: the workflow's `down -v` removes the whole stack and
// nothing here is real data. The one thing that is put back is the realm's access token lifespan (see the last test).
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { ADMIN_USERNAME, COOPS, endUserSessions, findUsers, loginAs, releasePassword, setAccessTokenLifespan, settleTemporaryPassword } from './release-helpers'

test.describe.configure({ mode: 'serial' })

const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
const OFFICER_B = { phone: '0900000031', name: 'Can Bo Probe B' } // staff-task and notification probes
const OFFICER_C = { phone: '0900000032', name: 'Can Bo Probe C' } // the officer whose session an administrator ends
const TASK = { lb: '00000000-0000-4000-8000-0000000005a1', tc: '00000000-0000-4000-8000-0000000005a2' }
const TASK_NOT_FOUND = { code: 'NOT_FOUND', message: 'Không tìm thấy việc này.' }
const ALL_STATUSES = 'open,in_progress,done'

interface Task { id: string; status: string; assignee_ref: string; assignee_name: string }
interface Notice { id: string; title: string; read: boolean }

/** A browser context that is signed in through the real login page; the caller closes it. */
async function signIn(browser: Browser, username: string, role: Parameters<typeof loginAs>[3]): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL: BASE_URL })
  const page = await context.newPage()
  await loginAs(page, username, releasePassword(), role)
  return { context, page }
}

async function tasksOf(page: Page): Promise<Task[]> {
  const res = await page.request.get(`/api/staff-tasks?scope=all&status=${ALL_STATUSES}`)
  expect(res.status()).toBe(200)
  return ((await res.json()) as { tasks: Task[] }).tasks
}

async function noticesOf(page: Page): Promise<Notice[]> {
  const res = await page.request.get('/api/notifications?limit=100')
  expect(res.status()).toBe(200)
  return ((await res.json()) as { data: { notifications: Notice[] } }).data.notifications
}

async function expectError(res: Awaited<ReturnType<Page['request']['get']>>, status: number, expected: { code: string; message: string }, label: string) {
  expect(res.status(), label).toBe(status)
  expect(((await res.json()) as { error: { code: string; message: string } }).error, label).toEqual(expected)
}

test('the platform admin enables tea-core for TC and the TC manager invites two officers', async ({ page }) => {
  // GET /api/lots (the last test) belongs to the tea pack; the cooperative has none until an operator enables it.
  await loginAs(page, ADMIN_USERNAME, releasePassword(), 'platform_admin')
  const packs = await page.request.put(`/api/platform/htx/${COOPS.TC.code}/packs`, { data: { packs: ['tea-core'] } })
  expect(packs.status()).toBe(200)

  const manager = await signIn(page.context().browser()!, COOPS.TC.managerPhone, 'manager')
  try {
    for (const officer of [OFFICER_B, OFFICER_C]) {
      const res = await manager.page.request.post('/api/members/invite', { data: { fullName: officer.name, phone: officer.phone, pin: releasePassword(), role: 'officer' } })
      expect(res.status(), `invite ${officer.phone}`).toBe(201)
      // The invited officer's password is temporary (W3-26); the first-login change is settled so the tests below can log in as this account.
      await settleTemporaryPassword(officer.phone)
    }
  } finally {
    await manager.context.close()
  }
})

test('TC staff cannot start, finish or reassign a staff task of LB: 404 "Không tìm thấy việc này.", and the task is unchanged for its owner', async ({ browser }) => {
  const officer = await signIn(browser, OFFICER_B.phone, 'officer')
  const tcManager = await signIn(browser, COOPS.TC.managerPhone, 'manager')
  const lbManager = await signIn(browser, COOPS.LB.managerPhone, 'manager')
  try {
    // Control: the same manager can finish a task of their own cooperative, so the 404s below come from the cooperative scope, not from the role or the route.
    const own = await tcManager.page.request.post(`/api/staff-tasks/${TASK.tc}/done`)
    expect(own.status()).toBe(200)
    expect(((await own.json()) as { task: Task }).task.status).toBe('done')

    // StaffTaskService.act/reassign look the task up inside the caller's cooperative first (find(htxCode, id)), so another cooperative's id is "not found".
    await expectError(await officer.page.request.post(`/api/staff-tasks/${TASK.lb}/start`), 404, TASK_NOT_FOUND, 'officer of TC starts a task of LB')
    await expectError(await officer.page.request.post(`/api/staff-tasks/${TASK.lb}/done`), 404, TASK_NOT_FOUND, 'officer of TC finishes a task of LB')
    // A manager may finish any task of their own cooperative, so for a manager only the cooperative scope can refuse this.
    await expectError(await tcManager.page.request.post(`/api/staff-tasks/${TASK.lb}/done`), 404, TASK_NOT_FOUND, 'manager of TC finishes a task of LB')
    await expectError(await tcManager.page.request.post(`/api/staff-tasks/${TASK.lb}/reassign`, { data: { assignee_ref: `user:${OFFICER_B.phone}` } }), 404, TASK_NOT_FOUND, 'manager of TC reassigns a task of LB')

    // Read back as the owner: still open, same assignee; and the TC manager's own list never shows it.
    const task = (await tasksOf(lbManager.page)).find((t) => t.id === TASK.lb)
    expect(task, 'the fixture task of LB: run release-staff-tasks.sql first').toBeTruthy()
    expect(task).toMatchObject({ status: 'open', assignee_ref: 'rel-roster-lb', assignee_name: 'Fake Roster LB' })
    expect((await tasksOf(tcManager.page)).map((t) => t.id)).not.toContain(TASK.lb)
  } finally {
    for (const user of [officer, tcManager, lbManager]) await user.context.close()
  }
})

test('a user marking another user\'s notification as read changes nothing; marking their own works', async ({ browser }) => {
  const a = await signIn(browser, COOPS.TC.managerPhone, 'manager')
  const b = await signIn(browser, OFFICER_B.phone, 'officer')
  try {
    const title = `Release probe ${Date.now()}`
    const announce = await a.page.request.post('/api/notifications/announce', { data: { title, body: 'Fake announcement for the own-row probe' } })
    expect(announce.status()).toBe(201)
    // One row per member of TC, so A and B each have their own copy of the announcement.
    const mine = (await noticesOf(a.page)).find((n) => n.title === title)
    const theirs = (await noticesOf(b.page)).find((n) => n.title === title)
    expect(mine, 'A has the announcement').toBeTruthy()
    expect(theirs, 'B has the announcement').toBeTruthy()
    expect(mine!.id).not.toBe(theirs!.id)
    expect([mine!.read, theirs!.read]).toEqual([false, false])

    // The route answers 200 { data: { success: true } } for any id (markAsRead is updateMany on { id, recipient_id: the caller }), so the status proves nothing:
    // the read-back of B's row does. The same call for A's own id then changes A's row, which shows the call itself works.
    const foreign = await a.page.request.put('/api/notifications', { data: { id: theirs!.id, action: 'mark-read' } })
    expect(foreign.status()).toBe(200)
    expect((await noticesOf(b.page)).find((n) => n.id === theirs!.id)?.read, 'B\'s notification stays unread').toBe(false)
    expect((await noticesOf(a.page)).find((n) => n.id === mine!.id)?.read, 'A\'s own is untouched by the call on B\'s id').toBe(false)

    const own = await a.page.request.put('/api/notifications', { data: { id: mine!.id, action: 'mark-read' } })
    expect(own.status()).toBe(200)
    expect((await noticesOf(a.page)).find((n) => n.id === mine!.id)?.read, 'A\'s own notification is read').toBe(true)
    expect((await noticesOf(b.page)).find((n) => n.id === theirs!.id)?.read, 'B\'s is still unread').toBe(false)
  } finally {
    await a.context.close()
    await b.context.close()
  }
})

// Set by the last test and put back by afterAll, which also runs when that test fails or times out.
let originalLifespan: number | undefined

test.afterAll(async () => {
  if (originalLifespan !== undefined) await setAccessTokenLifespan(originalLifespan)
})

test('after an administrator ends a session and the access token expires, GET /api/lots answers 401 with no data; another session still works', async ({ browser }) => {
  test.setTimeout(240_000)
  // CI only: a 60 s access token lifespan so the probe does not wait the product default of 5 minutes for the token to expire.
  // The product default is untouched (the realm file is not edited) and afterAll puts the value read here back. It applies to tokens issued after this line.
  originalLifespan = await setAccessTokenLifespan(60)

  const dead = await signIn(browser, OFFICER_C.phone, 'officer')
  const alive = await signIn(browser, COOPS.TC.managerPhone, 'manager')
  try {
    const before = await dead.page.request.get('/api/lots')
    expect(before.status(), 'before the logout the same request answers 200').toBe(200)
    expect(Array.isArray(((await before.json()) as { data: unknown }).data)).toBe(true)
    // Anchor for the "no data" check below: an officer reads the fixture lots of TC through the gateway (app_tea_lots.yaml select permission).
    expect(await before.text(), 'the 200 answer holds the fixture lots').toContain('REL-PROBE')

    const users = await findUsers(OFFICER_C.phone)
    expect(users).toHaveLength(1)
    await endUserSessions(users[0].id)

    // The cookie holds an access token that is still valid, so the API keeps answering 200 until it has really expired (about 60 s after the sign-in):
    // a refresh that Keycloak refuses inside the last 30 s keeps the valid token (token-refresh.ts:93-94). Then the refresh fails and the session is
    // dropped. Poll (bounded) instead of sleeping a fixed time; the other session must stay 200 throughout.
    let last = before
    const deadline = Date.now() + 90_000
    while (Date.now() < deadline) {
      last = await dead.page.request.get('/api/lots')
      expect((await alive.page.request.get('/api/lots')).status(), 'a session nobody ended keeps working').toBe(200)
      if (last.status() !== 200) break
      await dead.page.waitForTimeout(3_000)
    }
    // A poll that straddles the expiry second may be refused by requireTenant, the core token or the gateway with another message: only status and code here.
    expect(last.status(), 'the ended session is refused within 90 s').toBe(401)
    expect(((await last.json()) as { error: { code: string } }).error.code).toBe('UNAUTHORIZED')
    // After expiry the failed refresh is on the token, so the middleware answers: the whole body, with no data member.
    // The web counts the expiry from when it received the token, up to 1 s after Keycloak's: wait past that second so the gateway cannot answer first.
    await dead.page.waitForTimeout(1_500)
    const after = await dead.page.request.get('/api/lots')
    expect(after.status()).toBe(401)
    expect(await after.json()).toEqual({ error: { code: 'UNAUTHORIZED', message: 'Unauthorized access' } })
    expect(await after.text()).not.toContain('REL-PROBE')
    // The cause: the session endpoint of Auth.js reports the failed refresh (auth.ts session callback copies token.error).
    const session = await dead.page.request.get('/api/auth/session')
    expect(((await session.json()) as { error?: string }).error).toBe('RefreshFailed')

    // The page of the officer area no longer opens either: back to the login page.
    await dead.page.goto('/officer')
    await expect(dead.page).toHaveURL(/\/login/)
  } finally {
    await dead.context.close()
    await alive.context.close()
  }
})
