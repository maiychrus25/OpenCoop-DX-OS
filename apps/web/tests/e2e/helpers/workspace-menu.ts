// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { expect, type Locator, type Page } from '@playwright/test'

/**
 * The menu of the Workspace shell. Core 1.45.0 had a sidebar (`nav a`, `data-testid=sidebar`, the "Mở menu" button); the Workspace shell
 * (WorkspaceShell.tsx) has none for the manager, officer, farmer and accountant. Its menu is the launcher: the brand button opens a dialog of
 * app tiles (WorkspaceOverlays.tsx LauncherModal); an app with several pages lists them as links under "Chức năng" (right-click menu of the
 * tile, WorkspaceShell.tsx AppContextMenu actions) or directly on a click for a core app. These helpers do what a person does there, on a
 * desktop and on a phone alike, and never open a window except for an app with a single page.
 */
const BRAND = 'OpenCoop — mở tất cả ứng dụng'
const GRID_SEARCH = 'Tìm ứng dụng trong launcher'
const TILE = 'button[aria-haspopup="menu"]'

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const launcher = (page: Page) => page.getByTestId('launcher-dialog')

/** Opens the launcher (or returns to its app grid when it shows the pages of one app) with an empty search. */
export async function openLauncher(page: Page): Promise<Locator> {
  const dialog = launcher(page)
  if (!(await dialog.isVisible())) await page.getByRole('button', { name: BRAND }).click()
  await expect(dialog).toBeVisible()
  const back = dialog.getByRole('button', { name: 'Tất cả ứng dụng' })
  if (await back.isVisible()) await back.click()
  await expect(dialog.getByRole('searchbox', { name: GRID_SEARCH })).toBeVisible()
  return dialog
}

export async function closeLauncher(page: Page): Promise<void> {
  if (await launcher(page).isVisible()) await page.getByRole('button', { name: 'Đóng danh sách ứng dụng' }).click()
  await expect(launcher(page)).toBeHidden()
}

/** Closes the window of an app that was opened in a frame (a single-page app), so a later page load does not restore it. */
async function closeFrameWindow(page: Page): Promise<void> {
  const windowOfFrame = page.locator('section', { has: page.locator('iframe[data-workspace-app]') })
  await windowOfFrame.getByRole('button', { name: /^Đóng / }).click()
  await expect(page.locator('iframe[data-workspace-app]')).toHaveCount(0)
}

/**
 * Right-clicks a tile and chooses the first of the given menu actions. An app that already has a window (a core app holding the page
 * the shell is on) offers "Hiện cửa sổ" and no pages list, so its window is closed first ("Đóng cửa sổ", WorkspaceShell.tsx:1385); the
 * shell makes the window again on the next page load. Throws when none of the actions exists: a tile that cannot be opened is a failure.
 */
async function tileAction(page: Page, tile: Locator, ...actions: RegExp[]): Promise<void> {
  const menu = page.getByRole('menu')
  await tile.click({ button: 'right' })
  await expect(menu).toBeVisible()
  const close = menu.getByRole('menuitem', { name: /^Đóng cửa sổ$/ })
  if (await close.count()) {
    await close.click()
    await tile.click({ button: 'right' })
    await expect(menu).toBeVisible()
  }
  for (const action of actions) {
    const item = menu.getByRole('menuitem', { name: action })
    if (await item.count()) {
      await item.click()
      return
    }
  }
  throw new Error(`The menu of the tile "${await tile.getAttribute('aria-label')}" has none of: ${actions.join(', ')}`)
}

/**
 * Closes the in-shell window of a tile (no frame: Notes, the assistant, a core app), if one is open. The window may already be open when
 * the visit starts (Notes is in the default workspace), so the tile's menu is read first and the item is used only when it is there.
 * The menu is read again afterwards: the item must be gone, which shows the window really closed.
 */
async function closeShellWindowOf(page: Page, title: string): Promise<void> {
  const dialog = await openLauncher(page)
  await dialog.getByRole('searchbox', { name: GRID_SEARCH }).fill(title)
  const tile = dialog.getByRole('button', { name: title, exact: true })
  const menu = page.getByRole('menu')
  const close = menu.getByRole('menuitem', { name: /^Đóng cửa sổ$/ })
  await tile.click({ button: 'right' })
  await expect(menu).toBeVisible()
  if (await close.count()) await close.click()
  await tile.click({ button: 'right' })
  await expect(menu).toBeVisible()
  await expect(close).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
}

type EntryOptions = { href?: string; app?: string; exact?: boolean }

/**
 * The entry of the menu with this label (and, when given, a target containing `href`, or equal to it with `exact`): a link in the pages
 * list of the app that has it, or, for an app with a single page, the app's own tile. `app` narrows the search to that app title; with
 * no label and no app every tile is visited. A single-page tile counts only when the window it opens goes to `href` and, without an
 * `href`, carries the label in its title. When nothing matches, the locator matches nothing (so an absence assertion on it is real).
 * The launcher is left open: close it with `closeLauncher`.
 */
export async function menuEntry(page: Page, label: string | undefined, opts: EntryOptions = {}): Promise<Locator> {
  const { href = '', app, exact = false } = opts
  const query = app ?? label ?? ''
  const hasTarget = (target: string | null) => !!target && (exact ? target === href : target.includes(href))
  const has = (text: string | null) => !!label && (text ?? '').toLowerCase().includes(label.toLowerCase())
  // An empty `href` must not become `a[href*=""]`: a CSS substring selector with an empty value matches nothing.
  const link = !href ? 'a[href]' : exact ? `a[href="${href}"]` : `a[href*="${href}"]`
  const links = (dialog: Locator) => (label ? dialog.locator(link).filter({ hasText: label }) : dialog.locator(link))
  let dialog = await openLauncher(page)
  await expect(dialog.locator(TILE).first()).toBeVisible() // the menu is rendered: an empty result below is a real absence
  await dialog.getByRole('searchbox', { name: GRID_SEARCH }).fill(query)
  const titles = await dialog.locator(TILE).evaluateAll(tiles => tiles.map(tile => tile.getAttribute('aria-label') ?? ''))
  const single: string[] = []
  const trail: string[] = [`tiles for "${query}": ${JSON.stringify(titles)}`]
  for (const title of titles) {
    dialog = await openLauncher(page)
    await dialog.getByRole('searchbox', { name: GRID_SEARCH }).fill(query)
    await tileAction(page, dialog.getByRole('button', { name: title, exact: true }), /^Chức năng$/, /^(Mở|Hiện cửa sổ)$/)
    const back = dialog.getByRole('button', { name: 'Tất cả ứng dụng' })
    // Either the pages of the app are listed, or the app opened its only page in a window and the launcher closed.
    await expect.poll(async () => (await back.isVisible()) || !(await dialog.isVisible())).toBe(true)
    if (await back.isVisible()) {
      await expect(dialog.getByRole('searchbox', { name: 'Tìm chức năng' })).toHaveValue('') // the list is no longer narrowed by the old query
      if (await links(dialog).count()) return links(dialog)
      trail.push(`${title}: pages list with ${JSON.stringify(await dialog.locator('a').allInnerTexts())}`)
      continue
    }
    const frame = page.locator('iframe[data-workspace-app]')
    if (await frame.first().waitFor({ state: 'attached', timeout: 3_000 }).then(() => true, () => false)) {
      // An app with a single page: its tile is the entry, and the window it opened shows where the entry goes.
      // Only the window this tile opened may be there (every helper closes the frame windows it opens), or `.first()` could be another app.
      await expect(frame).toHaveCount(1)
      const target = await frame.first().getAttribute('src')
      const windowTitle = await frame.first().getAttribute('title')
      await closeFrameWindow(page)
      trail.push(`${title}: window ${windowTitle} -> ${target}`)
      // Without an `href` the tile must be shown to be the one of the label: it carries the label, or the menu has a route with that
      // label in the group of the app whose page the window loaded.
      const proven = !!href || has(title) || has(windowTitle) || (!!label && !!target &&
        (await routeGroups(page, label)).some(group => new RegExp(`/apps/${escapeRegExp(group)}(/|$)`).test(target)))
      if (hasTarget(target) && proven) single.push(title)
    } else {
      trail.push(`${title}: shell window, no pages`)
      await closeShellWindowOf(page, title) // a window of the shell itself (Notes, the assistant): it has no page to point at
    }
  }
  dialog = await openLauncher(page)
  if (!single.length && !(await links(dialog).count())) console.log(`menuEntry "${label ?? ''}" found nothing. ${trail.join(' | ')}`) // the reason an absence or a miss is real
  return single.length ? dialog.getByRole('button', { name: single[0], exact: true }) : links(dialog)
}

/** The command palette (spotlight): one row per route of the menu with its group, with no limit (WorkspaceOverlays.tsx:393-440). */
async function openSpotlight(page: Page): Promise<Locator> {
  const dialog = page.getByTestId('spotlight-dialog')
  await page.getByRole('button', { name: 'Tìm kiếm ứng dụng và lệnh' }).click()
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('option').first()).toBeVisible()
  return dialog
}

async function closeSpotlight(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Đóng tìm kiếm' }).click()
  await expect(page.getByTestId('spotlight-dialog')).toBeHidden()
}

/**
 * The groups of the routes of the menu labelled exactly `label` (spotlight rows: the title is the route label, the small text its group).
 * For a route of a mini-app the group is the app id, the `<id>` of `/<role>/apps/<id>/...`; for a core route it is the name of a menu group.
 */
async function routeGroups(page: Page, label: string): Promise<string[]> {
  const spotlight = await openSpotlight(page)
  const rows = await spotlight.getByRole('option').evaluateAll(
    options => options.map(option => [option.querySelector('strong')?.textContent ?? '', option.querySelector('small')?.textContent ?? '']),
  )
  await closeSpotlight(page)
  return rows.filter(([title]) => title.trim() === label).map(([, group]) => group.trim())
}

/**
 * Asserts that no entry of the menu (the label of any route and its group, from the spotlight, which lists every route of the menu) and
 * no app of the launcher grid matches `pattern`. The old check read the whole sidebar text.
 */
export async function expectNoTeaInMenu(page: Page, pattern: RegExp): Promise<void> {
  const spotlight = await openSpotlight(page)
  await expect(spotlight).not.toContainText(pattern)
  await closeSpotlight(page)
  await expect(await openLauncher(page)).not.toContainText(pattern)
  await closeLauncher(page)
}

/**
 * Asserts that the menu offers (or, with `absent`, does not offer) the entry, then closes it. A check by label alone reads the spotlight,
 * which lists every route of the menu; a check by target (`href`, `app`) visits the apps of the launcher.
 */
export async function expectMenuEntry(page: Page, label: string | undefined, opts: EntryOptions & { absent?: boolean } = {}): Promise<void> {
  if (label && !opts.href && !opts.app) {
    const spotlight = await openSpotlight(page)
    // The sample apps of the shell ("Bản mẫu · …") are not routes of the menu.
    const rows = spotlight.getByRole('option').filter({ hasText: label }).filter({ hasNotText: 'Bản mẫu' })
    if (opts.absent) await expect(rows).toHaveCount(0)
    else await expect(rows.first()).toBeVisible()
    await closeSpotlight(page)
    return
  }
  const entry = await menuEntry(page, label, opts)
  if (opts.absent) await expect(entry).toHaveCount(0)
  else await expect(entry.first()).toBeVisible()
  await closeLauncher(page)
}

/**
 * Goes to the page of a menu entry the way the specs went through the sidebar link, but by loading the entry's own URL: a launcher entry
 * opens an iframe window, while the specs drive the page itself (WorkspaceShell renders the same route in its "route" window). The entry
 * must be inside the screen first (on a phone too), as it had to be to be clicked in the sidebar.
 */
export async function gotoMenuEntry(page: Page, label: string, opts: EntryOptions = {}): Promise<void> {
  const entry = (await menuEntry(page, label, opts)).first()
  await expect(entry).toBeVisible()
  let target: string | null
  if ((await entry.evaluate(el => el.tagName)) === 'A') {
    await entry.scrollIntoViewIfNeeded()
    await expect(entry).toBeInViewport()
    target = await entry.getAttribute('href')
  } else {
    await expect(entry).toBeInViewport()
    await tileAction(page, entry, /^(Mở|Hiện cửa sổ)$/)
    const frame = page.locator('iframe[data-workspace-app]')
    await expect(frame).toBeVisible()
    target = await frame.getAttribute('src')
    await closeFrameWindow(page)
  }
  expect(target, `the menu entry "${label}" has a target`).toBeTruthy()
  await page.goto(target!)
}

/**
 * Sets the interface scale to 100% in the control center, the way a person would (it is kept in the browser's storage per account, so
 * later page loads keep it). The shell is 80% by default as a CSS `zoom` on its root (WorkspaceShell.module.css .desktopRoot), and
 * Playwright cannot click inside an iframe under a CSS zoom: it aims at the wrong point, "element is outside of the viewport" or the shell
 * "intercepts pointer events" (reproduced with a zoomed page that holds an iframe with a button), so a click in a mini-app never lands.
 */
export async function setFullInterfaceScale(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Mở trung tâm điều khiển' }).click()
  const dialog = page.getByTestId('control-center-dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('slider', { name: 'Tỷ lệ giao diện' }).fill('100')
  await expect(dialog.getByText('100%', { exact: true }).first()).toBeVisible()
  await page.getByRole('button', { name: 'Đóng trung tâm điều khiển' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByTestId('workspace-shell')).toHaveCSS('zoom', '1')
}

/**
 * Asserts that the shell shows the name of the cooperative. Wide screens show it on the tenant button of the top bar; at 1150 px and
 * below that button is hidden (WorkspaceShell.module.css `.tenantButton`), and at 800 px and below so is the account button. The launcher
 * footer ("<cooperative> · <role>", WorkspaceOverlays.tsx LauncherModal, no media rule hides it) shows the same name at every width, so
 * it is read there. The spotlight row "Tài khoản và vai trò" cannot be used: its click opens the profile and then closes the overlay.
 */
export async function expectCooperativeName(page: Page, name: string): Promise<void> {
  const width = page.viewportSize()?.width
  if (width === undefined) throw new Error('expectCooperativeName needs a page with a viewport')
  if (width > 1150) {
    await expect(page.getByRole('button', { name: /^Hợp tác xã và tài khoản/ })).toContainText(name)
    return
  }
  const dialog = await openLauncher(page)
  await expect(dialog.getByText(new RegExp(`^${escapeRegExp(name)} · `))).toBeVisible() // the footer; an app title never has " · "
  await closeLauncher(page)
}
