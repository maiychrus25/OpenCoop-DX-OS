// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Workspace navigation, Launcher: the user opens the launcher with a click, clicks an app tile or a page entry, and the app window shows the
// page of the target. Needs the real stack with the demo cooperatives and accounts, and `./dxos install miniapps/tea-tour` (CI runs it):
//   E2E_CORE=1 E2E_BASE_URL=http://localhost:3000 npx playwright test tests/e2e/workspace --project=chromium --no-deps
// Nothing here is skipped: a missing stack or a missing app is a failure.
import { expect, test } from '@playwright/test'
import { openLauncher } from '../helpers/workspace-menu'
import { DESKTOP, expectWindowShowsPage, openFunctionList, signInAs, signInOther, windowContent, windowIframe } from './support'

test.use({ viewport: DESKTOP })

test.describe('Launcher opens apps and pages with a click', () => {
  test('manager_tc: the OpenTea tile opens its first page in the app window', async ({ page }) => {
    await signInAs(page, 'manager_tc', 'manager')
    const dialog = await openLauncher(page)
    await dialog.getByRole('button', { name: 'OpenTea', exact: true }).click()
    await expect(dialog).toBeHidden()
    // launchHref is the first page of the app (workspace-app-catalog.ts:64): the manager's first tea entry is the harvest calendar.
    await expectWindowShowsPage(page, 'app:opentea', '/manager/schedule', 'Lịch thu hái')
    await expect(page).toHaveURL(/\/manager\/dashboard$/) // the window loads the page: the shell's own URL does not change
  })

  test('manager_tc: a page entry of OpenTea (Lô hàng) opens the lots page in the app window', async ({ page }) => {
    await signInAs(page, 'manager_tc', 'manager')
    const dialog = await openLauncher(page)
    await openFunctionList(page, dialog, 'OpenTea')
    await dialog.getByRole('link', { name: 'Lô hàng', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expectWindowShowsPage(page, 'app:opentea', '/manager/lots', 'Lô hàng')
    await expect(page).toHaveURL(/\/manager\/dashboard$/)
  })

  test('manager_tc: the installed tea-tour app tile opens the app in its frame with its page', async ({ page }) => {
    await signInAs(page, 'manager_tc', 'manager')
    const dialog = await openLauncher(page)
    // A single-page plugin: the tile's title is the installed app's name (workspace-app-catalog.ts:51, app-nav.ts:26).
    await dialog.getByRole('button', { name: 'Đặt tour đồi chè', exact: true }).click()
    await expect(dialog).toBeHidden()
    // The window opens the manager's entry of the app (launchHref, workspace-app-catalog.ts:66; app-nav.ts:27 strips the trailing slash).
    await expect(windowIframe(page, 'app:plugin:tea-tour')).toHaveAttribute('src', '/manager/apps/tea-tour')
    // Two frames: the window holds the mini-app frame (MiniAppFrame.tsx), which holds the app's own h1 (kit.html app_header).
    const app = windowContent(page, 'app:plugin:tea-tour').frameLocator('iframe[title="Đặt tour đồi chè"]')
    await expect(app.getByRole('heading', { level: 1, name: 'Tour đồi chè HTX TC', exact: true })).toBeVisible()
  })

  test('farmer_tc: the tea-tour tile opens the guide page "Lịch dẫn tour" in the app frame', async ({ page }) => {
    await signInAs(page, 'farmer_tc', 'farmer')
    const dialog = await openLauncher(page)
    // The farmer's only entry of the plugin is the guide page, so its tile opens that page (launchHref falls back to routes[0]).
    await dialog.getByRole('button', { name: 'Đặt tour đồi chè', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(windowIframe(page, 'app:plugin:tea-tour')).toHaveAttribute('src', '/farmer/apps/tea-tour/guide')
    const app = windowContent(page, 'app:plugin:tea-tour').frameLocator('iframe[title="Đặt tour đồi chè"]')
    await expect(app.getByRole('heading', { level: 1, name: 'Lịch dẫn tour', exact: true })).toBeVisible() // guide.html: kit.app_header("Lịch dẫn tour")
  })

  test('manager_tc: the Kho ứng dụng tile (one page) opens the app store in its window', async ({ page }) => {
    await signInAs(page, 'manager_tc', 'manager')
    const dialog = await openLauncher(page)
    await dialog.getByRole('button', { name: 'Kho ứng dụng', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expectWindowShowsPage(page, 'app:store', '/manager/app-store', 'Kho ứng dụng')
  })

  test('officer_tc: a page entry of OpenTea (Lô hàng) opens the officer lots page', async ({ page }) => {
    await signInAs(page, 'officer_tc', 'officer')
    const dialog = await openLauncher(page)
    await openFunctionList(page, dialog, 'OpenTea')
    await dialog.getByRole('link', { name: 'Lô hàng', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expectWindowShowsPage(page, 'app:opentea', '/officer/lots', 'Quản lý Lô hàng')
  })

  test('farmer_tc: a page entry of OpenTea (Sổ tiền) opens the farmer ledger', async ({ page }) => {
    await signInAs(page, 'farmer_tc', 'farmer')
    const dialog = await openLauncher(page)
    await openFunctionList(page, dialog, 'OpenTea')
    await dialog.getByRole('link', { name: 'Sổ tiền', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expectWindowShowsPage(page, 'app:opentea', '/farmer/ledger', 'Sổ tiền')
  })

  test('accountant_tc: a page entry of OpenTea (Bàn cân) opens the weighing desk', async ({ page }) => {
    await signInOther(page, 'accountant_tc', '/accountant/dashboard')
    const dialog = await openLauncher(page)
    await openFunctionList(page, dialog, 'OpenTea')
    await dialog.getByRole('link', { name: 'Bàn cân', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expectWindowShowsPage(page, 'app:opentea', '/accountant/weighing', 'Bàn cân')
  })
})
