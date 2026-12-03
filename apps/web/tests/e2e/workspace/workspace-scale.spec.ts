// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Interface scale and the Dock over a primary action (PO decision W3-15, section 2). The shell is 80% by default (WorkspaceShell.module.css
// .desktopRoot, zoom from the preference) and 100% is set by setFullInterfaceScale. Each combination logs in at its scale and viewport,
// scrolls a screen with a bottom action to its end the way a person does (a wheel over the form's padding), and checks that the primary
// action is inside the viewport, is the topmost element at its centre point, and does not overlap the Dock's box. The lot form is a
// viewport-level overlay (lots.module.css .overlay, position fixed), so the route window is not used as a bound. The lot form is then submitted with a real click. Only route pages are used: no iframe is clicked, because Playwright has trouble
// with clicks in iframes under CSS zoom at 80%.
// The stack must run with DXOS_LABS=1, as for tea-a3.spec.ts.
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { DEMO_PASSWORD, SMOKE_PASSWORD, keycloakLogin } from '../helpers/keycloak-login'

type Box = { x: number; y: number; width: number; height: number }

const DESKTOP = { width: 1280, height: 720 }
const PHONE = { width: 390, height: 844 }
const SCALES = [
  { percent: 80, fullScale: false },
  { percent: 100, fullScale: true },
] as const

function intersects(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

async function boxOf(locator: Locator, what: string): Promise<Box> {
  const box = await locator.boundingBox()
  expect(box, `${what} has a box on the page`).not.toBeNull()
  return box!
}

/**
 * Scrolls the scroll container of the action to its end with a wheel over the form's right padding (12 px beyond the form's edge, inside
 * the container's padding), so the wheel reaches the container and not a field inside it.
 */
async function wheelToEnd(page: Page, action: Locator): Promise<void> {
  const form = page.locator('form', { has: action })
  const formBox = await boxOf(form, 'the form of the primary action')
  const view = page.viewportSize()!
  // The point is kept inside the visible part of the form, so it cannot fall off the screen or outside the form.
  const top = Math.max(formBox.y, 0)
  const bottom = Math.min(formBox.y + formBox.height, view.height)
  await page.mouse.move(Math.min(formBox.x + formBox.width + 12, view.width - 1), (top + bottom) / 2)
  await page.mouse.wheel(0, 3000)
  await expect.poll(() => action.evaluate((el: Element) => {
    let node = el.parentElement
    while (node && !(/(auto|scroll)/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight)) node = node.parentElement
    return !node || node.scrollTop + node.clientHeight >= node.scrollHeight - 2
  })).toBe(true)
}

/**
 * Checks the primary action once it is reachable: inside the viewport, topmost at its centre point, and clear of the Dock's box.
 * No route-window bound is checked, because the lot form is a viewport-level overlay.
 */
async function expectReachablePrimaryAction(page: Page, action: Locator, label: string, testInfo: TestInfo): Promise<void> {
  await wheelToEnd(page, action)
  await testInfo.attach(`${label}.png`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

  const viewport = page.viewportSize()
  expect(viewport, 'the page has a viewport').not.toBeNull()
  const button = await boxOf(action, `${label}: the primary action`)
  expect(
    button.x >= 0 && button.y >= 0 && button.x + button.width <= viewport!.width && button.y + button.height <= viewport!.height,
    `${label}: the primary action is inside the ${viewport!.width}x${viewport!.height} viewport (box ${JSON.stringify(button)})`,
  ).toBe(true)

  const topmost = await action.evaluate((el: Element, point: { x: number; y: number }) => {
    const hit = document.elementFromPoint(point.x, point.y)
    return hit !== null && (hit === el || el.contains(hit))
  }, { x: button.x + button.width / 2, y: button.y + button.height / 2 })
  expect(topmost, `${label}: the primary action is the topmost element at its centre point`).toBe(true)

  const dock = await boxOf(page.getByRole('navigation', { name: 'Thanh ứng dụng Dock' }), `${label}: the Dock`)
  expect(intersects(dock, button), `${label}: the Dock does not overlap the primary action (Dock ${JSON.stringify(dock)})`).toBe(false)
}

/** The scale is asserted, not assumed: the 80% default and the 100% set by keycloakLogin must both be in effect. */
async function expectScale(page: Page, percent: number): Promise<void> {
  await expect(page.getByTestId('workspace-shell')).toHaveCSS('zoom', percent === 80 ? '0.8' : '1')
}

async function openLotForm(page: Page): Promise<void> {
  await page.goto('/officer/lots')
  await page.getByRole('button', { name: '+ Tạo lô mới' }).click()
  await page.getByPlaceholder('VD: Chè Trung du').fill('Chè theo tỷ lệ')
  await page.getByLabel('TC-A2 — Chè LDP1').check()
}

test.describe('Workspace scale: the lot form at 1280x720', () => {
  test.use({ viewport: DESKTOP })
  for (const scale of SCALES) {
    test(`${scale.percent}%: "Tạo lô hàng" is reachable and creates a lot`, async ({ page }, testInfo) => {
      test.setTimeout(300_000)
      expect(process.env.E2E_CORE, 'the real stack is needed: set E2E_CORE=1').toBeTruthy()
      await keycloakLogin(page, 'smoke_officer_tc', SMOKE_PASSWORD, 'officer', scale.fullScale)
      await expectScale(page, scale.percent)
      await openLotForm(page)
      await expectScale(page, scale.percent)

      const submit = page.getByRole('button', { name: 'Tạo lô hàng', exact: true })
      await expectReachablePrimaryAction(page, submit, `desktop-${scale.percent}`, testInfo)

      const created = page.waitForResponse(r => r.url().endsWith('/api/lots') && r.request().method() === 'POST', { timeout: 30_000 })
      await submit.click()
      const response = await created
      expect(response.ok(), 'the lot is created').toBe(true)
      const lotCode: string = (await response.json()).data.lot_code
      expect(lotCode).toMatch(/^TC-/)
      await expect(page.getByRole('heading', { name: 'Tạo Lô hàng mới' })).toBeHidden()
      await expect(page.getByText(lotCode, { exact: true })).toBeVisible()
    })
  }
})

test.describe('Workspace scale: phone 390x844', () => {
  test.use({ viewport: PHONE })
  for (const scale of SCALES) {
    test(`${scale.percent}%: the lot form's "Tạo lô hàng" is reachable and creates a lot`, async ({ page }, testInfo) => {
      test.setTimeout(300_000)
      expect(process.env.E2E_CORE, 'the real stack is needed: set E2E_CORE=1').toBeTruthy()
      await keycloakLogin(page, 'smoke_officer_tc', SMOKE_PASSWORD, 'officer', scale.fullScale)
      await expectScale(page, scale.percent)
      await openLotForm(page)
      await expectScale(page, scale.percent)

      const submit = page.getByRole('button', { name: 'Tạo lô hàng', exact: true })
      await expectReachablePrimaryAction(page, submit, `phone-lot-${scale.percent}`, testInfo)

      const created = page.waitForResponse(r => r.url().endsWith('/api/lots') && r.request().method() === 'POST', { timeout: 30_000 })
      await submit.click()
      const response = await created
      expect(response.ok(), 'the lot is created').toBe(true)
      const lotCode: string = (await response.json()).data.lot_code
      expect(lotCode).toMatch(/^TC-/)
      await expect(page.getByRole('heading', { name: 'Tạo Lô hàng mới' })).toBeHidden()
      await expect(page.getByText(lotCode, { exact: true })).toBeVisible()
    })

    // A second screen at 390 px with a bottom action: the farmer's journal entry form is a route page (not a modal) whose submit is the
    // last control of a long form, the screen a farmer uses most on a phone. It is checked, not clicked, so no entry is written.
    test(`${scale.percent}%: the journal form's "Gửi chờ duyệt" is reachable`, async ({ page }, testInfo) => {
      test.setTimeout(300_000)
      expect(process.env.E2E_CORE, 'the real stack is needed: set E2E_CORE=1').toBeTruthy()
      await keycloakLogin(page, 'farmer_tc', DEMO_PASSWORD, 'farmer', scale.fullScale)
      await expectScale(page, scale.percent)
      await page.goto('/farmer/journal/new')
      await expectScale(page, scale.percent)
      await expectReachablePrimaryAction(page, page.getByRole('button', { name: 'Gửi chờ duyệt' }), `phone-journal-${scale.percent}`, testInfo)
    })
  }
})
