// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Workspace navigation, roles and plugins: each role sees its own entries on the Spotlight, the Launcher and the Dock, and none of another
// role's. A cooperative without the tea pack (ST, shrimp) gets no tea entry on any of the three surfaces. Entry labels are the role menu's
// (src/lib/navigation/role-menus.ts) and the tea-tour plugin's menu (miniapps/tea-tour/app.yaml: manager and farmer only).
import { expect, test, type Locator, type Page } from '@playwright/test'
import { closeLauncher, expectCooperativeName, openLauncher } from '../helpers/workspace-menu'
import { DESKTOP, DOCK_NAME, SPOTLIGHT_INPUT, closeSpotlightByButton, openSpotlightByButton, signInAs, signInOther, windowContent, windowIframe } from './support'

test.use({ viewport: DESKTOP })

/** A Spotlight row whose title (its `<strong>`) is exactly `label`; a row that only contains the text does not count. */
function rowTitled(page: Page, spotlight: Locator, label: string): Locator {
  const exact = new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)
  return spotlight.getByRole('option').filter({ has: page.locator('strong', { hasText: exact }) })
}

/** Each label of `own` is a Spotlight row with that exact title; no row contains any label of `notOwn` (the rows list every route). */
async function expectSpotlightEntries(page: Page, own: string[], notOwn: string[]): Promise<void> {
  const spotlight = await openSpotlightByButton(page)
  await expect(spotlight.getByRole('combobox', { name: SPOTLIGHT_INPUT })).toBeVisible()
  await expect(spotlight.getByRole('option').first()).toBeVisible() // the menu has loaded: the absences below mean something
  for (const label of own) await expect(rowTitled(page, spotlight, label)).toHaveCount(1)
  for (const label of notOwn) await expect(spotlight.getByRole('option').filter({ hasText: label })).toHaveCount(0)
  await closeSpotlightByButton(page)
}

/**
 * The OpenTea app (the tea pack's entries: a tile of the Launcher and a Dock item when the cooperative has tea-core) and the tea-tour
 * plugin (a Launcher tile only for a role its manifest lists: manager and farmer). Each flag is the expected count, 1 or 0.
 */
async function expectTeaApp(page: Page, openTea: boolean, teaTour: boolean): Promise<void> {
  const dialog = await openLauncher(page)
  await expect(dialog.locator('button[aria-haspopup="menu"]').first()).toBeVisible() // the app grid has loaded (the tiles of workspace-menu.ts TILE)
  await expect(dialog.getByRole('button', { name: 'OpenTea', exact: true })).toHaveCount(openTea ? 1 : 0)
  await expect(dialog.getByRole('button', { name: 'Đặt tour đồi chè', exact: true })).toHaveCount(teaTour ? 1 : 0)
  await closeLauncher(page)
  const dock = page.getByRole('navigation', { name: DOCK_NAME })
  await expect(dock.getByRole('button', { name: 'OpenTea', exact: true })).toHaveCount(openTea ? 1 : 0)
}

test.describe('Each role sees its own entries', () => {
  test('manager_tc: manager and tea entries, the tea-tour plugin, and none of the officer, farmer or accountant entries', async ({ page }) => {
    await signInAs(page, 'manager_tc', 'manager')
    await expectSpotlightEntries(page, ['Quản lý thành viên', 'Bản đồ đối tác', 'Lô hàng', 'Tour đồi chè'], ['Nhật ký bệnh', 'Chẩn đoán', 'Bàn cân', 'Lịch dẫn tour'])
    await expectTeaApp(page, true, true)
  })

  test('officer_tc: officer and tea entries, and none of the manager, farmer, accountant or tea-tour entries', async ({ page }) => {
    await signInAs(page, 'officer_tc', 'officer')
    await expectSpotlightEntries(page, ['Nhật ký bệnh', 'Bản đồ', 'Lô hàng'], ['Quản lý thành viên', 'Bản đồ đối tác', 'Chẩn đoán', 'Bàn cân', 'Tour đồi chè', 'Lịch dẫn tour'])
    // The tea-tour plugin lists no officer entry (its manifest: manager and farmer), so the OpenTea tile is there and the plugin tile is not.
    await expectTeaApp(page, true, false)
  })

  test('farmer_tc: farmer and tea entries, the farmer tea-tour guide entry, and none of the manager, officer or accountant entries', async ({ page }) => {
    await signInAs(page, 'farmer_tc', 'farmer')
    await expectSpotlightEntries(page, ['Chẩn đoán', 'Sổ tiền', 'Lịch dẫn tour'], ['Quản lý thành viên', 'Nhật ký bệnh', 'Bàn cân', 'Tour đồi chè'])
    await expectTeaApp(page, true, true)
  })

  test('accountant_tc: accountant and tea entries, and none of the manager, officer, farmer or tea-tour entries', async ({ page }) => {
    await signInOther(page, 'accountant_tc', '/accountant/dashboard')
    await expectSpotlightEntries(page, ['Bàn cân', 'Phiếu cân', 'Bán hàng'], ['Quản lý thành viên', 'Chẩn đoán', 'Nhật ký bệnh', 'Tour đồi chè', 'Lịch dẫn tour'])
    await expectTeaApp(page, true, false)
  })
})

test.describe('A cooperative without the tea pack opens its apps', () => {
  // Spotlight rows are used for the officer and the farmer: their pages are not Launcher tiles in this suite's checks (not verified on the stack).
  test('manager_st (shrimp): the Dock item Kho ứng dụng opens the store, and the cooperative name is on the shell', async ({ page }) => {
    await signInAs(page, 'manager_st', 'manager')
    await page.getByRole('navigation', { name: DOCK_NAME }).getByRole('button', { name: 'Kho ứng dụng', exact: true }).click()
    await expect(windowIframe(page, 'app:store')).toHaveAttribute('src', '/manager/app-store')
    await expect(windowContent(page, 'app:store').getByRole('heading', { level: 1, name: 'Kho ứng dụng', exact: true })).toBeVisible()
    await expectCooperativeName(page, 'HTX Nuôi Tôm Sóc Trăng')
  })

  test('officer_st (shrimp): the Spotlight row Nông hộ opens the households page, and the cooperative name is on the shell', async ({ page }) => {
    await signInAs(page, 'officer_st', 'officer')
    const spotlight = await openSpotlightByButton(page)
    await rowTitled(page, spotlight, 'Nông hộ').click()
    await expect(windowIframe(page, 'app:members')).toHaveAttribute('src', '/officer/households')
    await expect(windowContent(page, 'app:members').getByRole('heading', { level: 1, name: 'Quản lý Nông hộ', exact: true })).toBeVisible()
    await expectCooperativeName(page, 'HTX Nuôi Tôm Sóc Trăng')
  })

  test('farmer_st (shrimp): the Spotlight row Bản tin opens the bulletin page, and the cooperative name is on the shell', async ({ page }) => {
    await signInAs(page, 'farmer_st', 'farmer')
    const spotlight = await openSpotlightByButton(page)
    await rowTitled(page, spotlight, 'Bản tin').click()
    await expect(windowIframe(page, 'app:home')).toHaveAttribute('src', '/farmer/bulletin')
    await expect(windowContent(page, 'app:home').getByRole('heading', { level: 1, name: 'Bản tin', exact: true })).toBeVisible()
    await expectCooperativeName(page, 'HTX Nuôi Tôm Sóc Trăng')
  })
})

test.describe('A cooperative without the tea pack', () => {
  test('manager_st (shrimp): no tea entry in the Spotlight, the Launcher or the Dock, and its core entries are there', async ({ page }) => {
    await signInAs(page, 'manager_st', 'manager')
    const teaLabels = [
      'Lịch thu hái', 'Duyệt nhật ký', 'Vùng trồng', 'Danh mục thuốc', 'Giá thu mua', 'Phiếu cân', 'Vật tư', 'Quyết toán', 'Bán hàng',
      'Báo cáo vụ/năm', 'Xưởng sao sấy', 'Chứng nhận', 'Lô hàng', 'Bản đồ đối tác', 'Thông báo Zalo', 'Tour đồi chè',
    ]
    await expectSpotlightEntries(page, ['Quản lý thành viên', 'Hồ sơ HTX', 'Kho ứng dụng'], teaLabels)
    await expectTeaApp(page, false, false)
    // The Dock keeps the core pins that have an app here (the Kho ứng dụng item, the store of this manager's menu).
    await expect(page.getByRole('navigation', { name: DOCK_NAME }).getByRole('button', { name: 'Kho ứng dụng', exact: true })).toBeVisible()
  })

  test('officer_st (shrimp): the cooperative name is on the shell, the core entries are there, and no tea entry is', async ({ page }) => {
    await signInAs(page, 'officer_st', 'officer')
    await expectCooperativeName(page, 'HTX Nuôi Tôm Sóc Trăng')
    await expectSpotlightEntries(page, ['Nông hộ', 'Bản tin'], ['Lịch thu hái', 'Nhật ký bệnh', 'Lô hàng', 'Tour đồi chè', 'Lịch dẫn tour'])
    await expectTeaApp(page, false, false)
  })

  test('farmer_st (shrimp): the cooperative name is on the shell, the core entries are there, and no tea entry is', async ({ page }) => {
    await signInAs(page, 'farmer_st', 'farmer')
    await expectCooperativeName(page, 'HTX Nuôi Tôm Sóc Trăng')
    await expectSpotlightEntries(page, ['Bản tin', 'Thông báo'], ['Lịch thu hái', 'Chẩn đoán', 'Sổ tiền', 'Lịch dẫn tour', 'Tour đồi chè'])
    await expectTeaApp(page, false, false)
  })
})
