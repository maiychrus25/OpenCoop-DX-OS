// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Workspace navigation, Spotlight: opened with its button or with Ctrl/Cmd+K, a query is typed, a result is picked with a click or with the
// keyboard, and the window shows the target page.
import { expect, test } from '@playwright/test'
import { DESKTOP, SPOTLIGHT_INPUT, closeSpotlightByButton, expectWindowShowsPage, openSpotlightByButton, signInAs, windowIframe } from './support'

test.use({ viewport: DESKTOP })

test.describe('Spotlight opens pages', () => {
  test('manager_tc: the Spotlight button opens it, Phiếu cân is picked with a click, and its page opens', async ({ page }) => {
    await signInAs(page, 'manager_tc', 'manager')
    const spotlight = await openSpotlightByButton(page)
    await spotlight.getByRole('combobox', { name: SPOTLIGHT_INPUT }).fill('Phiếu cân')
    const row = spotlight.getByRole('option').filter({ hasText: /^Phiếu cân/ })
    await expect(row).toHaveCount(1)
    await row.click()
    await expect(spotlight).toBeHidden()
    await expectWindowShowsPage(page, 'app:opentea', '/manager/leaf-tickets', 'Phiếu cân')
    await expect(page).toHaveURL(/\/manager\/dashboard$/)
  })

  test('manager_tc: Ctrl+K opens the Spotlight with the input focused, the keyboard picks Kho ứng dụng, and the app store opens', async ({ page }) => {
    await signInAs(page, 'manager_tc', 'manager')
    await page.keyboard.press('Control+K')
    const spotlight = page.getByTestId('spotlight-dialog')
    await expect(spotlight).toBeVisible()
    const input = spotlight.getByRole('combobox', { name: SPOTLIGHT_INPUT })
    await expect(input).toBeFocused()
    await input.pressSequentially('Kho ứng dụng')
    const options = spotlight.getByRole('option')
    await expect(options).toHaveCount(1)
    const first = options.first()
    await expect(first.locator('strong')).toHaveText('Kho ứng dụng')
    await expect(first).toHaveAttribute('aria-selected', 'true') // the row Enter selects (WorkspaceOverlays.tsx 412-415)
    await input.press('Enter')
    await expect(spotlight).toBeHidden()
    await expectWindowShowsPage(page, 'app:store', '/manager/app-store', 'Kho ứng dụng')
  })

  test('manager_tc: Escape closes the Spotlight without opening anything', async ({ page }) => {
    await signInAs(page, 'manager_tc', 'manager')
    const spotlight = await openSpotlightByButton(page)
    await spotlight.getByRole('combobox', { name: SPOTLIGHT_INPUT }).press('Escape')
    await expect(spotlight).toBeHidden()
    await expect(windowIframe(page, 'app:store')).toHaveCount(0)
    await expect(windowIframe(page, 'app:opentea')).toHaveCount(0)
  })

  test('officer_tc: the Spotlight finds Lô hàng and a click opens the officer lots page', async ({ page }) => {
    await signInAs(page, 'officer_tc', 'officer')
    const spotlight = await openSpotlightByButton(page)
    await spotlight.getByRole('combobox', { name: SPOTLIGHT_INPUT }).fill('Lô hàng')
    await spotlight.getByRole('option').filter({ hasText: /^Lô hàng/ }).click()
    await expect(spotlight).toBeHidden()
    await expectWindowShowsPage(page, 'app:opentea', '/officer/lots', 'Quản lý Lô hàng')
  })

  test('officer_tc: the Spotlight close button closes it when nothing is picked', async ({ page }) => {
    await signInAs(page, 'officer_tc', 'officer')
    const spotlight = await openSpotlightByButton(page)
    await closeSpotlightByButton(page)
    await expect(spotlight).toBeHidden()
  })
})
