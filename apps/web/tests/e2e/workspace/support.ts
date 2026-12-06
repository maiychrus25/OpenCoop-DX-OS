// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Shared steps of the Workspace navigation suite. Every locator here names the object it reads: the launcher dialog, the Dock nav, the
// window iframe of one window id (WorkspaceShell.tsx renders `<iframe data-workspace-app={win.id}>` for each framed window).
import { expect, type FrameLocator, type Locator, type Page } from '@playwright/test'
import { DEMO_PASSWORD, keycloakLogin, submitDevOtp } from '../helpers/keycloak-login'
import { setFullInterfaceScale } from '../helpers/workspace-menu'

export const DESKTOP = { width: 1280, height: 800 }
export const PHONE = { width: 390, height: 844 }

/** The accessible names of the shell controls (WorkspaceShell.tsx 894, 972; the Dock nav at 1276). */
export const SPOTLIGHT_BUTTON = 'Tìm kiếm ứng dụng và lệnh'
export const DOCK_NAME = 'Thanh ứng dụng Dock'
export const SPOTLIGHT_INPUT = 'Tìm ứng dụng hoặc thao tác'

/** The shared helper signs in farmer, officer and manager only (its role type); the other accounts land elsewhere, so they are signed in here. */
export async function signInAs(page: Page, username: string, role: 'farmer' | 'officer' | 'manager'): Promise<void> {
  await keycloakLogin(page, username, DEMO_PASSWORD, role)
}

/**
 * Signs in an account whose landing page is not `/<role>/dashboard` (accountant, platform_admin), then sets 100% like the shared helper.
 * The realm asks both roles for a one-time code after the password, as it asks a manager.
 */
export async function signInOther(page: Page, username: string, landingPath: string): Promise<void> {
  await page.goto('/login')
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
  await page.locator('#username').fill(username)
  await page.locator('#password').fill(DEMO_PASSWORD)
  await page.locator('#kc-login').click()
  await submitDevOtp(page)
  await page.waitForURL(`**${landingPath}`)
  // platform_admin keeps the admin shell, not the Workspace shell (AppShell.tsx:92-93), so it has no control center to set the scale in.
  if (landingPath !== '/platform') await setFullInterfaceScale(page)
}

/** The iframe of one window: `app:<appId>` for an app or a Core page opened from the menus, `app:plugin:<id>` for a mini-app. */
export function windowIframe(page: Page, windowId: string): Locator {
  return page.locator(`iframe[data-workspace-app="${windowId}"]`)
}

export function windowContent(page: Page, windowId: string): FrameLocator {
  return page.frameLocator(`iframe[data-workspace-app="${windowId}"]`)
}

/**
 * The page list of an app with several pages, the way a person reaches it: right-click (or long-press) the app tile, then the menu action
 * "Chức năng" (WorkspaceShell.tsx 1379; the trigger is WorkspaceOverlays.tsx 138-150). A plain click on such a tile opens its first page.
 */
export async function openFunctionList(page: Page, dialog: Locator, appTitle: string): Promise<void> {
  await dialog.getByRole('button', { name: appTitle, exact: true }).click({ button: 'right' })
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  await menu.getByRole('menuitem', { name: 'Chức năng', exact: true }).click()
  await expect(dialog.getByRole('searchbox', { name: 'Tìm chức năng' })).toBeVisible()
}

/** A Core page opened in its app window: the window iframe has the page's route as `src`, and the page's own h1 is in the frame. */
export async function expectWindowShowsPage(page: Page, windowId: string, src: string, heading: string): Promise<void> {
  await expect(windowIframe(page, windowId)).toHaveAttribute('src', src)
  await expect(windowContent(page, windowId).getByRole('heading', { level: 1, name: heading, exact: true })).toBeVisible()
}

/** The Spotlight, opened with its button; the input is the combobox of the dialog (WorkspaceOverlays.tsx 427-446). */
export async function openSpotlightByButton(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: SPOTLIGHT_BUTTON }).click()
  const spotlight = page.getByTestId('spotlight-dialog')
  await expect(spotlight).toBeVisible()
  return spotlight
}

/** Closes the Spotlight with its close button (WorkspaceOverlays.tsx 447). */
export async function closeSpotlightByButton(page: Page): Promise<void> {
  const spotlight = page.getByTestId('spotlight-dialog')
  await page.getByRole('button', { name: 'Đóng tìm kiếm' }).click()
  await expect(spotlight).toBeHidden()
}
