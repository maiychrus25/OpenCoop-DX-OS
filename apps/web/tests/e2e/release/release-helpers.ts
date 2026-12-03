// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Shared by the Release Acceptance browser specs (project `release`), which run against the release stack that
// .github/workflows/release-acceptance.yml has booted. release-auth.spec.ts creates the accounts below; later specs log in as them.
import type { Page } from '@playwright/test'
import { homeFor, type HumanRole } from '../../../src/lib/auth/roles'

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

/** Logs in through the real login page and the Keycloak form; waits for the role's own home page, so /unauthorized (no role) times out and fails. */
export async function loginAs(page: Page, username: string, password: string, role: HumanRole) {
  await page.goto('/login')
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
  await page.locator('#username').fill(username)
  await page.locator('#password').fill(password)
  await page.locator('#kc-login').click()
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

export interface KeycloakUser { id: string; username: string; enabled: boolean }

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
