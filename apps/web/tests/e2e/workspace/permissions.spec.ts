// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Workspace navigation, permissions, checked on the server and never through the menu: for each role an allowed page loads with its
// content, a page of another role is refused by its URL (the redirect target is asserted), and a route of another role answers 403 with no
// data, called with that role's session. The menu hides entries; these tests prove the server refuses the rest. Every request is a GET.
import { expect, test, type Locator, type Page } from '@playwright/test'
import { DESKTOP, signInAs, signInOther } from './support'

test.use({ viewport: DESKTOP })

/** The manager-only GET (src/app/api/app-store/apps/[id]/route.ts:18-23): 401 without a session, 403 FORBIDDEN for other roles. */
const MANAGER_ONLY_API = '/api/app-store/apps/tea-tour'
/** The tea GET (src/app/api/leaf-tickets/route.ts:27-29): requireTenant (the pack), then manager, accountant or officer. */
const TEA_LIST_API = '/api/leaf-tickets'
/** The tea-tour app through the web proxy (src/application/apps/forward-to-app.ts); the gateway answers for the app's own pages. */
const TEA_APP_PROXY = '/apps/tea-tour/'

/** The route window of the shell (WorkspaceShell.tsx:1095): a shell route's page renders there, so its headings are read there. */
function routeWindow(page: Page): Locator {
  return page.locator('section[data-window-id="route"]')
}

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
    await expect(routeWindow(page).getByRole('heading', { level: 1, name: 'Phiếu cân', exact: true })).toBeVisible()
    await expectRefusedPage(page, '/officer/lots')
    await expect(routeWindow(page).getByRole('heading', { level: 1, name: 'Quản lý Lô hàng', exact: true })).toHaveCount(0)
    // The control of the refusals below: the same API is open to the manager. 200 when the app is in the store; 404 only with APP_NOT_FOUND.
    const detail = await page.request.get(MANAGER_ONLY_API)
    if (detail.status() === 404) expect((await detail.json()).error.code).toBe('APP_NOT_FOUND')
    else expect(detail.status()).toBe(200)
  })

  test('officer_tc: an officer page loads; a manager page is refused by URL; the manager-only API refuses the officer', async ({ page }) => {
    await signInAs(page, 'officer_tc', 'officer')
    await page.goto('/officer/lots')
    await expect(routeWindow(page).getByRole('heading', { level: 1, name: 'Quản lý Lô hàng', exact: true })).toBeVisible()
    await expectRefusedPage(page, '/manager/leaf-tickets')
    await expect(routeWindow(page).getByRole('heading', { level: 1, name: 'Phiếu cân', exact: true })).toHaveCount(0)
    await expectForbiddenApi(page, MANAGER_ONLY_API)
  })

  test('farmer_tc: a farmer page loads; an officer page and a manager page are refused by URL; the manager-only API and the tea list refuse the farmer', async ({ page }) => {
    await signInAs(page, 'farmer_tc', 'farmer')
    await page.goto('/farmer/ledger')
    await expect(routeWindow(page).getByRole('heading', { level: 1, name: 'Sổ tiền', exact: true })).toBeVisible()
    await expectRefusedPage(page, '/officer/lots')
    await expectRefusedPage(page, '/manager/leaf-tickets')
    await expectForbiddenApi(page, MANAGER_ONLY_API)
    await expectForbiddenApi(page, TEA_LIST_API)
  })

  test('farmer_tc: the tea-tour app proxy refuses the farmer (401 or 403) with neither app content nor the signed-out page', async ({ page }) => {
    await signInAs(page, 'farmer_tc', 'farmer')
    // The gateway's role check answers before the app (platform/tests/smoke-apps.sh:305-321 accepts 401 or 403 and rejects the app's page).
    const response = await page.request.get(TEA_APP_PROXY)
    expect([401, 403]).toContain(response.status())
    const body = await response.text()
    expect(body).not.toContain('dxos-app.css')
    // The web proxy's own 401 is a signed-out page (forward-to-app.ts:17), not the gateway's refusal.
    expect(body).not.toContain('Phiên đăng nhập đã hết hạn')
  })

  test('accountant_tc: an accountant page loads; a farmer page and a manager page are refused by URL; the manager-only API refuses the accountant', async ({ page }) => {
    await signInOther(page, 'accountant_tc', '/accountant/dashboard')
    await page.goto('/accountant/weighing')
    await expect(routeWindow(page).getByRole('heading', { level: 1, name: 'Bàn cân', exact: true })).toBeVisible()
    await expectRefusedPage(page, '/farmer/ledger')
    await expectRefusedPage(page, '/manager/dashboard')
    await expectForbiddenApi(page, MANAGER_ONLY_API)
  })

  test('platform_admin: the platform page loads; a manager page is refused by URL; the manager-only API refuses the platform admin', async ({ page }) => {
    await signInOther(page, 'platform_admin', '/platform')
    await page.goto('/platform')
    // Platform headings stay page-level (not read in the route window), per the fix round ruling.
    await expect(page.getByRole('heading', { level: 1, name: 'Quản trị nền tảng', exact: true })).toBeVisible()
    await expectRefusedPage(page, '/manager/dashboard')
    await expectForbiddenApi(page, MANAGER_ONLY_API)
  })

  test('platform_admin: a click on the admin shell entry Danh mục thuốc opens the pesticide catalogue page', async ({ page }) => {
    // The admin shell has no Workspace (AppShell.tsx:92-93): its sidebar link is the click. The shortcut on /platform has a longer name, so it does not match.
    await signInOther(page, 'platform_admin', '/platform')
    await page.getByRole('link', { name: 'Danh mục thuốc', exact: true }).click()
    await expect(page).toHaveURL(/\/platform\/pesticides$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Danh mục thuốc BVTV', exact: true })).toBeVisible()
  })
})

test.describe('Cross-sector: a cooperative without a sector pack', () => {
  test('manager_st (shrimp): a tea page redirects to the dashboard, the tea app answers 404 through the proxy and its page shows not-found, and the tea API answers 403 PACK_NOT_ENABLED', async ({ page }) => {
    await signInAs(page, 'manager_st', 'manager')
    await page.goto('/manager/leaf-tickets')
    // The pack guard (src/lib/navigation/pack-guard.ts:11-15) redirects a page of a pack the cooperative lacks to its role's dashboard.
    await expect(page).toHaveURL(/\/manager\/dashboard$/)
    await expect(routeWindow(page).getByRole('heading', { level: 1, name: 'Phiếu cân', exact: true })).toHaveCount(0)
    // The tea-tour app is pack tea-core: an app a cooperative did not enable is the same 404 as a missing app (forward-to-app.ts:118-120).
    const proxy = await page.request.get(TEA_APP_PROXY)
    expect(proxy.status()).toBe(404)
    expect(await proxy.text()).toContain('Không có ứng dụng này')
    // The app page answers notFound() for this cooperative (manager/apps/[id]/page.tsx:26-31): the rendered not-found heading is awaited.
    await page.goto('/manager/apps/tea-tour')
    await expect(page.getByRole('heading', { name: 'Không tìm thấy trang', exact: true })).toBeVisible()
    await expect(page.locator('iframe[title="Đặt tour đồi chè"]')).toHaveCount(0)
    await expectForbiddenApi(page, TEA_LIST_API, 'PACK_NOT_ENABLED')
  })

  test('manager_tc (tea): the tea-tour app opens by its URL with its page, and the tea API answers 200 to the manager', async ({ page }) => {
    await signInAs(page, 'manager_tc', 'manager')
    await page.goto('/manager/apps/tea-tour')
    const app = page.frameLocator('iframe[title="Đặt tour đồi chè"]')
    await expect(app.getByRole('heading', { level: 1, name: 'Tour đồi chè HTX TC', exact: true })).toBeVisible()
    const response = await page.request.get(TEA_LIST_API)
    expect(response.status()).toBe(200)
  })
})

test.describe('Cross-cooperative: a manager reads only their own cooperative', () => {
  test('manager_lb (tea, LB): the tea-tour app page and its proxied body name the LB cooperative, not TC', async ({ page }) => {
    await signInAs(page, 'manager_lb', 'manager')
    await page.goto('/manager/apps/tea-tour')
    const app = page.frameLocator('iframe[title="Đặt tour đồi chè"]')
    await expect(app.getByRole('heading', { level: 1, name: 'Tour đồi chè HTX LB', exact: true })).toBeVisible()
    // The app's cooperative comes from the session's claims (miniapps/tea-tour/tea_tour/main.py:116, 175); the proxied page is the same app.
    const response = await page.request.get(TEA_APP_PROXY)
    expect(response.status()).toBe(200)
    const body = await response.text()
    expect(body).toContain('Tour đồi chè HTX LB')
    expect(body).not.toContain('Tour đồi chè HTX TC')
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
