// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Workspace navigation, roles and plugins: each role sees its own entries on the Spotlight, the Launcher and the Dock, and none of another
// role's. A cooperative without the tea pack (ST, shrimp) gets no tea entry on any of the three surfaces. Entry labels are the role menu's
// (src/lib/navigation/role-menus.ts) and the tea-tour plugin's menu (miniapps/tea-tour/app.yaml).
import { expect, test, type Page } from '@playwright/test'
import { closeLauncher, openLauncher } from '../helpers/workspace-menu'
import { DESKTOP, DOCK_NAME, SPOTLIGHT_INPUT, closeSpotlightByButton, openSpotlightByButton, signInAs, signInOther } from './support'

test.use({ viewport: DESKTOP })

/** Each label of `own` is a Spotlight row, and no row contains any label of `notOwn` (the rows list every route of the menu). */
async function expectSpotlightEntries(page: Page, own: string[], notOwn: string[]): Promise<void> {
  const spotlight = await openSpotlightByButton(page)
  await expect(spotlight.getByRole('combobox', { name: SPOTLIGHT_INPUT })).toBeVisible()
  await expect(spotlight.getByRole('option').first()).toBeVisible() // the menu has loaded: the absences below mean something
  for (const label of own) await expect(spotlight.getByRole('option').filter({ hasText: label }).first()).toBeVisible()
  for (const label of notOwn) await expect(spotlight.getByRole('option').filter({ hasText: label })).toHaveCount(0)
  await closeSpotlightByButton(page)
}

/** The OpenTea app (the tea pack's entries) is a tile of the Launcher and a Dock item: `present` says whether the cooperative has the pack. */
async function expectTeaApp(page: Page, present: boolean): Promise<void> {
  const dialog = await openLauncher(page)
  await expect(dialog.locator('button[aria-haspopup="menu"]').first()).toBeVisible() // the app grid has loaded (the tiles of workspace-menu.ts TILE)
  await expect(dialog.getByRole('button', { name: 'OpenTea', exact: true })).toHaveCount(present ? 1 : 0)
  await expect(dialog.getByRole('button', { name: 'Đặt tour đồi chè', exact: true })).toHaveCount(present ? 1 : 0)
  await closeLauncher(page)
  const dock = page.getByRole('navigation', { name: DOCK_NAME })
  await expect(dock.getByRole('button', { name: 'OpenTea', exact: true })).toHaveCount(present ? 1 : 0)
}

test.describe('Each role sees its own entries', () => {
  test('manager_tc: manager and tea entries, the tea-tour plugin, and none of the officer, farmer or accountant entries', async ({ page }) => {
    await signInAs(page, 'manager_tc', 'manager')
    await expectSpotlightEntries(page, ['Quản lý thành viên', 'Bản đồ đối tác', 'Lô hàng', 'Tour đồi chè'], ['Nhật ký bệnh', 'Chẩn đoán', 'Bàn cân', 'Lịch dẫn tour'])
    await expectTeaApp(page, true)
  })

  test('officer_tc: officer and tea entries, and none of the manager, farmer, accountant or tea-tour entries', async ({ page }) => {
    await signInAs(page, 'officer_tc', 'officer')
    await expectSpotlightEntries(page, ['Nhật ký bệnh', 'Bản đồ', 'Lô hàng'], ['Quản lý thành viên', 'Bản đồ đối tác', 'Chẩn đoán', 'Bàn cân', 'Tour đồi chè'])
    await expectTeaApp(page, true)
  })

  test('farmer_tc: farmer and tea entries, the farmer tea-tour guide page, and none of the manager, officer or accountant entries', async ({ page }) => {
    await signInAs(page, 'farmer_tc', 'farmer')
    await expectSpotlightEntries(page, ['Chẩn đoán', 'Sổ tiền', 'Lịch dẫn tour'], ['Quản lý thành viên', 'Nhật ký bệnh', 'Bàn cân', 'Tour đồi chè'])
    await expectTeaApp(page, true)
  })

  test('accountant_tc: accountant and tea entries, and none of the manager, officer or farmer entries', async ({ page }) => {
    await signInOther(page, 'accountant_tc', '/accountant/dashboard')
    await expectSpotlightEntries(page, ['Bàn cân', 'Phiếu cân', 'Bán hàng'], ['Quản lý thành viên', 'Chẩn đoán', 'Nhật ký bệnh', 'Tour đồi chè'])
    await expectTeaApp(page, true)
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
    await expectTeaApp(page, false)
    // The Dock keeps the core pins that have an app here (the Kho ứng dụng item, the store of this manager's menu).
    await expect(page.getByRole('navigation', { name: DOCK_NAME }).getByRole('button', { name: 'Kho ứng dụng', exact: true })).toBeVisible()
  })
})
