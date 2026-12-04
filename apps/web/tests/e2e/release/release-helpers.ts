// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Shared by the Release Acceptance browser specs (project `release`), which run against the release stack that
// .github/workflows/release-acceptance.yml has booted. release-auth.spec.ts creates the accounts below; later specs log in as them.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { request as playwrightRequest, type APIRequestContext, type BrowserContext, type Page, type Request } from '@playwright/test'
import { decode, encode } from 'next-auth/jwt'
import { homeFor, OTP_ROLES, type HumanRole } from '../../../src/lib/auth/roles'
import { base32Decode, totpCode } from '../helpers/totp'

const KEYCLOAK = 'http://localhost:8080'
const WEB_ORIGIN = new URL(process.env.E2E_BASE_URL ?? 'http://localhost:3000').origin

/** One throwaway password for every account of the run; the workflow generates it, masks it and scrubs it from the artifact. */
export function releasePassword(): string {
  const value = process.env.RELEASE_E2E_PASSWORD
  if (!value) throw new Error('RELEASE_E2E_PASSWORD is not set')
  return value
}

export const ADMIN_USERNAME = 'release_admin'

export const COOPS = {
  TC: { code: 'TC', name: 'HTX TC Release Acceptance', managerPhone: '0900000001', managerName: 'Quản Lý TC' },
  LB: { code: 'LB', name: 'HTX LB Release Acceptance', managerPhone: '0900000002', managerName: 'Quản Lý LB' },
} as const

/** The farmer registered with a good PIN (the one value the brief fixes); the account has no other use. */
export const GOOD_PIN_FARMER = { phone: '0900000010', pin: '482915' }

// OTP_ROLES (the roles whose login asks for a one-time code, W3-24) comes from src/lib/auth/roles.ts. The production realm has no fixed secret: the first login sets one up.
const OTP_FILE = path.join(os.tmpdir(), 'dxos-release-otp.json')  // outside the repo and the uploaded artifact; the stack is throwaway
const OTP_PERIOD_MS = 30_000
type OtpState = Record<string, { secret: string; lastStep: number }>
const readOtpState = (): OtpState => (fs.existsSync(OTP_FILE) ? (JSON.parse(fs.readFileSync(OTP_FILE, 'utf-8')) as OtpState) : {})

/**
 * Answers the OTP step after the password. A user with no authenticator yet gets Keycloak's "configure" page: the helper reads the secret
 * from its manual mode, keeps it for the next login of that user and submits the first code. The production realm refuses a code it has
 * already accepted, so a second login in the same 30 s step waits for the next one.
 */
export async function answerOtp(page: Page, username: string) {
  await page.locator('#otp, #totp').first().waitFor()
  const state = readOtpState()
  const enrolling = await page.locator('#totp').count() > 0
  if (enrolling) {
    await page.locator('#mode-manual').click()
    const secret = (await page.locator('#kc-totp-secret-key').innerText()).replace(/\s/g, '')
    state[username] = { secret, lastStep: 0 }
  }
  const entry = state[username]
  if (!entry) throw new Error(`no OTP secret is known for ${username}`)
  let now = Date.now()
  if (Math.floor(now / OTP_PERIOD_MS) <= entry.lastStep) {
    await page.waitForTimeout(OTP_PERIOD_MS - (now % OTP_PERIOD_MS) + 500)
    now = Date.now()
  }
  entry.lastStep = Math.floor(now / OTP_PERIOD_MS)
  fs.writeFileSync(OTP_FILE, JSON.stringify(state), { mode: 0o600 })
  await page.locator(enrolling ? '#totp' : '#otp').fill(totpCode(base32Decode(entry.secret), now))
  await page.locator(enrolling ? '#saveTOTPBtn' : '#kc-login').click()
}

/** Logs in through the real login page and the Keycloak form; waits for the role's own home page, so /unauthorized (no role) times out and fails. */
export async function loginAs(page: Page, username: string, password: string, role: HumanRole) {
  await page.goto('/login')
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
  await page.locator('#username').fill(username)
  await page.locator('#password').fill(password)
  await page.locator('#kc-login').click()
  if (OTP_ROLES.includes(role)) await answerOtp(page, username)
  await page.waitForURL((url) => url.origin === WEB_ORIGIN && url.pathname.startsWith(homeFor(role)))
}

async function adminToken(): Promise<string> {
  const user = process.env.KEYCLOAK_ADMIN
  const pass = process.env.KEYCLOAK_ADMIN_PASSWORD
  if (!user || !pass) throw new Error('KEYCLOAK_ADMIN and KEYCLOAK_ADMIN_PASSWORD are not set')
  const res = await fetch(`${KEYCLOAK}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: 'admin-cli', grant_type: 'password', username: user, password: pass }),
  })
  if (!res.ok) throw new Error(`Keycloak admin login failed with ${res.status}`)
  return ((await res.json()) as { access_token: string }).access_token
}

export interface KeycloakUser { id: string; username: string; enabled: boolean; requiredActions?: string[] }

/** Keycloak users of the realm with exactly this username (an empty list when there is none). */
export async function findUsers(username: string): Promise<KeycloakUser[]> {
  const res = await fetch(`${KEYCLOAK}/admin/realms/agrimarket/users?username=${encodeURIComponent(username)}&exact=true`, {
    headers: { Authorization: `Bearer ${await adminToken()}` },
  })
  if (!res.ok) throw new Error(`Keycloak user lookup failed with ${res.status}`)
  return (await res.json()) as KeycloakUser[]
}

/** Stands in for the manager's approval of a pending registration. */
export async function enableUser(id: string) {
  const res = await fetch(`${KEYCLOAK}/admin/realms/agrimarket/users/${id}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${await adminToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: true }),
  })
  if (!res.ok) throw new Error(`Keycloak enable failed with ${res.status}`)
}

const REALM_URL = `${KEYCLOAK}/admin/realms/agrimarket`

/** Sets the realm's access token lifespan (seconds) and returns the value it had. Used by release-session.spec.ts only. */
export async function setAccessTokenLifespan(seconds: number): Promise<number> {
  const headers = { Authorization: `Bearer ${await adminToken()}`, 'Content-Type': 'application/json' }
  const read = await fetch(REALM_URL, { headers })
  if (!read.ok) throw new Error(`Keycloak realm read failed with ${read.status}`)
  const previous = ((await read.json()) as { accessTokenLifespan: number }).accessTokenLifespan
  const res = await fetch(REALM_URL, { method: 'PUT', headers, body: JSON.stringify({ accessTokenLifespan: seconds }) })
  if (!res.ok) throw new Error(`Keycloak realm update failed with ${res.status}`)
  return previous
}

/** Ends every Keycloak session of the user, as an administrator does with "Sign out" on the user's Sessions tab. */
export async function endUserSessions(id: string) {
  const res = await fetch(`${REALM_URL}/users/${id}/logout`, { method: 'POST', headers: { Authorization: `Bearer ${await adminToken()}` } })
  if (!res.ok) throw new Error(`Keycloak user logout failed with ${res.status}`)
}

/**
 * Stands in for the first-login password change of a staff account that a route created with a temporary password (W3-26): sets the same
 * password again as a permanent one, which also removes the UPDATE_PASSWORD action. The specs that log in as such an account many times call this once;
 * the real update-password step is walked through in release-auth.spec.ts.
 */
export async function settleTemporaryPassword(username: string) {
  const [user] = await findUsers(username)
  if (!user) throw new Error(`No Keycloak user ${username}`)
  const res = await fetch(`${REALM_URL}/users/${user.id}/reset-password`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${await adminToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'password', value: releasePassword(), temporary: false }),
  })
  if (!res.ok) throw new Error(`Keycloak password reset failed with ${res.status}`)
}

/** The number of Keycloak login sessions of the user (0 after an administrator, or a role raise, ended them). */
export async function sessionCount(id: string): Promise<number> {
  const res = await fetch(`${REALM_URL}/users/${id}/sessions`, { headers: { Authorization: `Bearer ${await adminToken()}` } })
  if (!res.ok) throw new Error(`Keycloak sessions lookup failed with ${res.status}`)
  return ((await res.json()) as unknown[]).length
}

/** Submits the real login form and stops at the Keycloak page that comes next; the caller says which page it expects. */
export async function submitLoginForm(page: Page, username: string, password: string) {
  await page.goto('/login')
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
  await page.locator('#username').fill(username)
  await page.locator('#password').fill(password)
  await page.locator('#kc-login').click()
}

/** On Keycloak's update-password page: fills and submits the new password and returns at once (another step may follow, such as the OTP set-up). */
export async function submitNewPassword(page: Page, newPassword: string) {
  await page.locator('#password-new').fill(newPassword)
  await page.locator('#password-confirm').fill(newPassword)
  await page.locator('#kc-passwd-update-form').locator('input[type="submit"], button[type="submit"]').first().click()
}

/** On Keycloak's update-password page: sets the new password and waits for the role's home page. */
export async function changePasswordAtFirstLogin(page: Page, newPassword: string, role: HumanRole) {
  await submitNewPassword(page, newPassword)
  await page.waitForURL((url) => url.origin === WEB_ORIGIN && url.pathname.startsWith(homeFor(role)))
}

/**
 * Signs in again through the Keycloak SSO cookie of the page's context: no password and no one-time code are asked, so no form must appear.
 * The realm's `browser` flow starts with `auth-cookie` (ALTERNATIVE): a live SSO session skips the `forms` subflow, where the password and the
 * OTP of the money roles are required. A forced re-authentication (`prompt=login`, `max_age`: W3-28) does reach `forms`; that is `loginAs`, which answers both.
 */
export async function ssoRelogin(page: Page, role: HumanRole) {
  await page.goto('/login')
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
  await page.waitForURL((url) => url.origin === WEB_ORIGIN && url.pathname.startsWith(homeFor(role)))
}

// The Auth.js session cookie: `authjs.session-token` over http (the release stack serves http://localhost), `__Secure-` over https.
const SESSION_COOKIE = /^(__Secure-)?authjs\.session-token$/

async function sessionCookie(context: BrowserContext) {
  const found = (await context.cookies()).filter((cookie) => SESSION_COOKIE.test(cookie.name))
  if (found.length !== 1) throw new Error(`expected one session cookie, found ${found.length}`)
  return found[0]
}

function authSecret(): string {
  const value = process.env.AUTH_SECRET
  if (!value) throw new Error('AUTH_SECRET is not set')
  return value
}

/** The session JWT behind the cookie, decoded with the stack's AUTH_SECRET (the cookie name is the salt, as in Auth.js). */
export async function readSession(context: BrowserContext): Promise<Record<string, unknown>> {
  const cookie = await sessionCookie(context)
  const token = await decode({ token: cookie.value, secret: authSecret(), salt: cookie.name })
  if (!token) throw new Error('the session cookie could not be decoded')
  return token
}

/** Forgets the web session only: the Keycloak SSO cookies of the context stay. */
export async function dropWebSession(context: BrowserContext) {
  await context.clearCookies({ name: SESSION_COOKIE })
}

/** The real session cookie of the context, and the same cookie re-encoded with only `authTime` changed (the stack's own AUTH_SECRET and salt). */
async function forgedSessionCookie(context: BrowserContext, authTime: number) {
  const real = await sessionCookie(context)
  const session = await readSession(context)
  const forged = await encode({ token: { ...session, authTime }, secret: authSecret(), salt: real.name })
  return { real, forged: { ...real, value: forged } }
}

/**
 * Runs `action` with an API client that carries the real session re-encoded with only `authTime` changed. The client has a cookie jar of its own,
 * not the page's: Auth.js re-issues the session cookie on every response (`/api/auth/session`, the middleware), so a late response to a page request
 * that left before the forgery would overwrite it in a shared jar and the money action would run with the real, recent session.
 * Not a waited 15 minutes: it shows what the server does with an old auth_time, not how Keycloak ages one.
 */
export async function withAuthTime<T>(context: BrowserContext, authTime: number, action: (api: APIRequestContext) => Promise<T>): Promise<T> {
  const { forged } = await forgedSessionCookie(context, authTime)
  const api = await playwrightRequest.newContext({ baseURL: WEB_ORIGIN, storageState: { cookies: [forged], origins: [] } })
  try {
    return await action(api)
  } finally {
    await api.dispose()
  }
}

/**
 * Follows the requests of a page that can still answer with a `Set-Cookie`. Long-lived streams (the notification bell's EventSource) are left out:
 * they never finish, so `networkidle` would never arrive on a page that shows the bell. Attach it before the page loads; `stop()` detaches it.
 */
export function watchInFlight(page: Page) {
  const pending = new Set<Request>()
  const track = (request: Request) => { if (!['eventsource', 'websocket'].includes(request.resourceType())) pending.add(request) }
  const done = (request: Request) => { pending.delete(request) }
  page.on('request', track)
  page.on('requestfinished', done)
  page.on('requestfailed', done)
  return {
    /** Resolves when every request in flight now has its response headers (a failed request counts as done); bounded at 10 s. */
    async settle() {
      const seen = Array.from(pending).map((request) => request.response().catch(() => null))
      let timer: NodeJS.Timeout | undefined
      try {
        await Promise.race([Promise.all(seen), new Promise((resolve) => { timer = setTimeout(resolve, 10_000) })])
      } finally {
        clearTimeout(timer)
      }
    },
    stop() {
      page.off('request', track)
      page.off('requestfinished', done)
      page.off('requestfailed', done)
    },
  }
}

/**
 * Leaves the page's context with the real session re-encoded with `authTime`, so the next money action is refused until a new sign-in replaces
 * the cookie. The cookie must stay in the page's own jar, where a response to an earlier page request can replace it (see withAuthTime): the requests
 * in flight are awaited, the cookie is written, the requests in flight at that moment are awaited again, and the jar must still decode to `authTime`;
 * otherwise the forgery is repeated. It throws when the cookie never settles. A request sent after the write carries the forged cookie.
 */
export async function ageSession(page: Page, authTime: number, watch: ReturnType<typeof watchInFlight>) {
  const context = page.context()
  for (let attempt = 0; attempt < 5; attempt++) {
    await watch.settle()
    const { forged } = await forgedSessionCookie(context, authTime)
    await context.addCookies([forged])
    await watch.settle()
    if ((await readSession(context)).authTime === authTime) return
  }
  throw new Error('the aged session cookie did not stay in the browser context')
}
