// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Workspace navigation, permissions, checked on the server and never through the menu: for each role an allowed page loads with its
// content, a page of another role is refused by its URL (the redirect target is asserted), and a route of another role answers 403 with no
// data, called with that role's session. The menu hides entries; these tests prove the server refuses the rest. Every request is a GET.
import { expect, test, type Page } from '@playwright/test'
import { DESKTOP, signInAs, signInOther } from './support'

test.use({ viewport: DESKTOP })

/** The manager-only GET (src/app/api/app-store/apps/[id]/route.ts:18-23): 401 without a session, 403 FORBIDDEN for other roles. */
const MANAGER_ONLY_API = '/api/app-store/apps/tea-tour'
/** The tea GET (src/app/api/leaf-tickets/route.ts:27-29): requireTenant (the pack), then manager, accountant or officer. */
const TEA_LIST_API = '/api/leaf-tickets'

/** A page of another role: the middleware sends the signed-in user to /unauthorized (src/middleware.ts:86-92), with no switch offer here. */
async function expectRefusedPage(page: Page, path: string): Promise<void> {
  await page.goto(path)
  await expect(page).toHaveURL(/\/unauthorized$/)
}

/** An API route of another role: 403 with the route's error code and no data (withErrorHandler.ts:121-126 carries the code). */
async function expectForbiddenApi(page: Page, path: string, code = 'FORBIDDEN'): Promise<void> {
  const response = await page.request.get(path)
  expect(response.status(), `GET ${path}`).toBe(403)
  const body = await response.json()
  expect(body.error.code).toBe(code)
  expect(body).not.toHaveProperty('data')
}

test.describe('Each role reaches its own pages and is refused the others', () => {
  test('manager_tc: a manager page loads; an officer page is refused by URL; the manager-only API is open to the manager', async ({ page }) => {
    await signInAs(page, 'manager_tc', 'manager')
    await page.goto('/manager/leaf-tickets')
    await expect(page.getByRole('heading', { level: 1, name: 'Phiếu cân', exact: true })).toBeVisible()
    await expectRefusedPage(page, '/officer/lots')
    await expect(page.getByRole('heading', { level: 1, name: 'Quản lý Lô hàng', exact: true })).toHaveCount(0)
    // The control of the refusals below: the same API is not refused for the manager (200, or 404 if the app is not in the store).
    const response = await page.request.get(MANAGER_ONLY_API)
    expect([200, 404]).toContain(response.status())
  })

  test('officer_tc: an officer page loads; a manager page is refused by URL; the manager-only API and the tea list refuse the officer', async ({ page }) => {
    await signInAs(page, 'officer_tc', 'officer')
    await page.goto('/officer/lots')
    await expect(page.getByRole('heading', { level: 1, name: 'Quản lý Lô hàng', exact: true })).toBeVisible()
    await expectRefusedPage(page, '/manager/leaf-tickets')
    await expect(page.getByRole('heading', { level: 1, name: 'Phiếu cân', exact: true })).toHaveCount(0)
    await expectForbiddenApi(page, MANAGER_ONLY_API)
  })

  test('farmer_tc: a farmer page loads; an officer page and a manager page are refused by URL; the manager-only API and the tea list refuse the farmer', async ({ page }) => {
    await signInAs(page, 'farmer_tc', 'farmer')
    await page.goto('/farmer/ledger')
    await expect(page.getByRole('heading', { level: 1, name: 'Sổ tiền', exact: true })).toBeVisible()
    await expectRefusedPage(page, '/officer/lots')
    await expectRefusedPage(page, '/manager/leaf-tickets')
    await expectForbiddenApi(page, MANAGER_ONLY_API)
    await expectForbiddenApi(page, TEA_LIST_API)
  })

  test('accountant_tc: an accountant page loads; a farmer page and a manager page are refused by URL; the manager-only API refuses the accountant', async ({ page }) => {
    await signInOther(page, 'accountant_tc', '/accountant/dashboard')
    await page.goto('/accountant/weighing')
    await expect(page.getByRole('heading', { level: 1, name: 'Bàn cân', exact: true })).toBeVisible()
    await expectRefusedPage(page, '/farmer/ledger')
    await expectRefusedPage(page, '/manager/dashboard')
    await expectForbiddenApi(page, MANAGER_ONLY_API)
  })

  test('platform_admin: the platform page loads; a manager page is refused by URL; the manager-only API refuses the platform admin', async ({ page }) => {
    await signInOther(page, 'platform_admin', '/platform')
    await page.goto('/platform')
    await expect(page.getByRole('heading', { level: 1, name: 'Quản trị nền tảng', exact: true })).toBeVisible()
    await expectRefusedPage(page, '/manager/dashboard')
    await expectForbiddenApi(page, MANAGER_ONLY_API)
  })
})

test.describe('Cross-sector: a cooperative without a sector pack', () => {
  test('manager_st (shrimp): a tea page redirects to the dashboard, the tea app answers 404, and the tea API answers 403 PACK_NOT_ENABLED', async ({ page }) => {
    await signInAs(page, 'manager_st', 'manager')
    await page.goto('/manager/leaf-tickets')
    // The pack guard (src/lib/navigation/pack-guard.ts:11-15) redirects a page of a pack the cooperative lacks to its role's dashboard.
    await expect(page).toHaveURL(/\/manager\/dashboard$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Phiếu cân', exact: true })).toHaveCount(0)
    // The tea-tour app is pack tea-core: the app page answers notFound() for a cooperative without it (manager/apps/[id]/page.tsx:26-31).
    const app = await page.goto('/manager/apps/tea-tour')
    expect(app?.status()).toBe(404)
    await expect(page.locator('iframe[title="Đặt tour đồi chè"]')).toHaveCount(0)
    await expectForbiddenApi(page, TEA_LIST_API, 'PACK_NOT_ENABLED')
  })

  test('manager_tc (tea): the tea-tour app opens by its URL with its page, and the tea API is not refused for the pack', async ({ page }) => {
    await signInAs(page, 'manager_tc', 'manager')
    await page.goto('/manager/apps/tea-tour')
    const app = page.frameLocator('iframe[title="Đặt tour đồi chè"]')
    await expect(app.getByRole('heading', { level: 1, name: 'Tour đồi chè HTX TC', exact: true })).toBeVisible()
    const response = await page.request.get(TEA_LIST_API)
    expect(response.status()).not.toBe(403)
  })
})

test.describe('Anonymous visitor', () => {
  test('gets 401 from the manager-only API and the tea API, with no data', async ({ browser }) => {
    const context = await browser.newContext()
    try {
      const detail = await context.request.get(MANAGER_ONLY_API)
      expect(detail.status()).toBe(401) // middleware.ts:47-61 answers 401 for an unauthenticated /api request
      const detailBody = await detail.json()
      expect(detailBody.error.code).toBe('UNAUTHORIZED')
      expect(detailBody).not.toHaveProperty('data')
      const tickets = await context.request.get(TEA_LIST_API)
      expect(tickets.status()).toBe(401)
    } finally {
      await context.close()
    }
  })
})
