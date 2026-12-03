// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Release Acceptance W3-18 (end to end) and the W3-19 probe, run by project `release` against the booted release stack.
// The workflow runs this spec once with DXOS_WORKSPACE_DEMO unset, and again after it recreates the web container with
// DXOS_WORKSPACE_DEMO=1 (DXOS_DEPLOYMENT stays production): the same checks must pass both times.
import { test, expect, type Page } from '@playwright/test'
import { COOPS, loginAs, releasePassword } from './release-helpers'

const SAMPLE_WINDOW_IDS = ['files', 'members', 'agent', 'store'] as const
const SAMPLE_WINDOWS = SAMPLE_WINDOW_IDS.map((id) => `[data-window-id="${id}"]`).join(', ')
const DEMO_TEXTS = [/Dữ liệu minh họa/, /Chế độ trình diễn/, /Tài khoản trải nghiệm nhanh/]

/** No demo band, no demo account box or chip, no sample window in the DOM. */
async function expectNoDemoInterface(page: Page) {
  for (const text of DEMO_TEXTS) {
    await expect(page.getByText(text), `no "${text.source}" on the page`).toHaveCount(0)
  }
  await expect(page.locator('[data-testid^="demo-login-"]')).toHaveCount(0)
  await expect(page.locator(SAMPLE_WINDOWS)).toHaveCount(0)
}

test('the login page shows no demo band, demo account box or demo chip', async ({ page }) => {
  await page.goto('/login')
  await expect(page.getByRole('button', { name: 'Đăng nhập', exact: true })).toBeVisible()
  await expectNoDemoInterface(page)
})

test('a signed-in manager sees no demo interface and no sample window', async ({ page }) => {
  await loginAs(page, COOPS.TC.managerPhone, releasePassword(), 'manager')
  await expect(page.getByRole('region', { name: 'Không gian làm việc' })).toBeVisible()
  await expectNoDemoInterface(page)
})

test('Spotlight offers no sample entries and opens no sample window', async ({ page }) => {
  await loginAs(page, COOPS.TC.managerPhone, releasePassword(), 'manager')
  await page.keyboard.press('Control+K')
  const input = page.getByRole('combobox', { name: 'Tìm ứng dụng hoặc thao tác' })
  for (const query of ['', 'tai lieu', 'thanh vien', 'xuong ai', 'kho ung dung']) {
    await input.fill(query)
    await expect(page.getByRole('option').filter({ hasText: 'Bản mẫu' })).toHaveCount(0)
  }
  await expect(page.locator(SAMPLE_WINDOWS)).toHaveCount(0)
})

test('every Dock item opens no sample window', async ({ page }) => {
  await loginAs(page, COOPS.TC.managerPhone, releasePassword(), 'manager')
  const dock = page.getByRole('navigation', { name: 'Thanh ứng dụng Dock' })
  const count = await dock.getByRole('button').count()
  for (let index = 0; index < count; index += 1) {
    // Fresh locator each time: opening a window can re-render the dock.
    const button = dock.getByRole('button').nth(index)
    if ((await button.getAttribute('aria-label')) === 'Tất cả ứng dụng') continue
    await button.click()
    await expect(page.locator(SAMPLE_WINDOWS)).toHaveCount(0)
  }
})

test('every Launcher item opens no sample window', async ({ page }) => {
  await loginAs(page, COOPS.TC.managerPhone, releasePassword(), 'manager')
  const count = await openLauncherCount(page)
  for (let index = 0; index < count; index += 1) {
    // Choosing an item closes the launcher, so it is opened again for every item.
    await page.getByRole('button', { name: 'Tất cả ứng dụng' }).click()
    await page.getByTestId('launcher-dialog').getByRole('button').nth(index).click()
    await expect(page.locator(SAMPLE_WINDOWS)).toHaveCount(0)
  }
})

test('a core app opens the real Core route, not a sample window', async ({ page }) => {
  await loginAs(page, COOPS.TC.managerPhone, releasePassword(), 'manager')
  const home = page.getByRole('region', { name: 'Không gian làm việc' })
  await home.getByRole('button', { name: /^Tài liệu/ }).click()
  await expect(page.locator('iframe[src="/manager/documents"]')).toHaveCount(1)
  await expect(page.locator(SAMPLE_WINDOWS)).toHaveCount(0)
})

async function openLauncherCount(page: Page): Promise<number> {
  await page.getByRole('button', { name: 'Tất cả ứng dụng' }).click()
  const count = await page.getByTestId('launcher-dialog').getByRole('button').count()
  await page.keyboard.press('Escape')
  return count
}
