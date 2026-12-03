// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Workspace navigation, Dock: a real click on a Dock item opens its app and the window shows the page, on desktop and on a 390 px phone.
// The item used is "Kho ứng dụng" (a pinned app with one page, WorkspaceShell.tsx openCatalogApp): one click, one window, no list.
import { expect, test } from '@playwright/test'
import { expectNoOverflow } from '../helpers/app-kit'
import { DESKTOP, DOCK_NAME, PHONE, expectWindowShowsPage, signInAs, windowContent, windowIframe } from './support'

test.describe('Dock opens apps with a click', () => {
  test.use({ viewport: DESKTOP })

  test('manager_tc: a click on the Dock item Kho ứng dụng opens the app store, and the item is the active one', async ({ page }) => {
    await signInAs(page, 'manager_tc', 'manager')
    const dock = page.getByRole('navigation', { name: DOCK_NAME })
    const item = dock.getByRole('button', { name: 'Kho ứng dụng', exact: true })
    await expect(item).toBeVisible()
    await item.click()
    await expectWindowShowsPage(page, 'app:store', '/manager/app-store', 'Kho ứng dụng')
    await expect(item).toHaveAttribute('aria-current', 'true') // WorkspaceShell.tsx 1307: the item of the top window's app
    await expect(page).toHaveURL(/\/manager\/dashboard$/)
  })
})

test.describe('Dock on a 390 px phone', () => {
  test.use({ viewport: DESKTOP })

  test('manager_tc: the Dock is in view on a 390 px phone, a click opens Kho ứng dụng, and the page does not overflow', async ({ page }) => {
    await signInAs(page, 'manager_tc', 'manager')
    // Set after the sign-in, which runs the control center at desktop width (the scale is kept per account in the browser storage).
    await page.setViewportSize(PHONE)
    const dock = page.getByRole('navigation', { name: DOCK_NAME })
    await expect(dock).toBeInViewport()
    await dock.getByRole('button', { name: 'Kho ứng dụng', exact: true }).click()
    // On a phone only the top window is shown (WorkspaceShell.tsx isMobileViewport): this window must be the visible one.
    await expect(windowIframe(page, 'app:store')).toBeVisible()
    await expect(windowContent(page, 'app:store').getByRole('heading', { level: 1, name: 'Kho ứng dụng', exact: true })).toBeVisible()
    // The shell and the framed page: the window's iframe is titled with the route label (WorkspaceShell.tsx:1181), "Kho ứng dụng".
    await expectNoOverflow(page, 'Kho ứng dụng')
  })
})
