// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Quick notes screen (WP06-02) at 390 x 844 and 1440 x 900, light and dark: no page-level overflow, capture and the
// "Chuyển thành việc" dialog operable by keyboard. The session is forged and the notes API is mocked.
//
// The CI job "Wave 6 Layout Screens" runs it with the switch on. By hand: The page looks up the session and the tenant in the
// database, which a bare machine does not have: run it only where the dev server can reach one.
// Command (from apps/web, with the switch on for the dev server Playwright starts):
//   DXOS_QUICK_NOTES=1 npx playwright test tests/e2e/layout/quick-notes.spec.ts

import { test, expect, type Locator, type Page } from '@playwright/test'
import { expectNoOverflow } from '../helpers/app-kit'
import { shootLayout } from '../helpers/layout-shot'
import { mockSessionCookie } from '../helpers/forged-session'
import { setFullInterfaceScale } from '../helpers/workspace-menu'

const note = (overrides: Record<string, unknown> = {}) => ({
  id: 'n1',
  content: 'Hỏi giá phân bón của đại lý ở Bảo Lộc',
  tags: ['vật tư'],
  triageState: 'inbox',
  linkedTaskId: null,
  dataStatus: 'real',
  createdAt: '2026-12-03T10:00:00Z',
  updatedAt: '2026-12-03T10:00:00Z',
  ...overrides,
})

/** Presses Tab until the target has focus: how a keyboard user reaches a control. Fails after 80 presses. */
async function tabTo(page: Page, target: Locator) {
  for (let step = 0; step < 80; step++) {
    if (await target.evaluate((element) => element === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error('keyboard focus never reached the target')
}

const viewports = [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]

async function mockNotesApi(page: Page) {
  await page.route(/\/api\/workspace\/notes/, async (route) => {
    const request = route.request()
    if (request.method() === 'GET') return route.fulfill({ json: { data: { notes: [note()] } } })
    if (request.method() === 'POST') return route.fulfill({ status: 201, json: { data: note({ id: 'n2', content: 'Ghi chú mới' }) } })
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'x' } } })
  })
}

for (const viewport of viewports) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`quick notes at ${viewport.width}x${viewport.height} in ${colorScheme}: no overflow, keyboard capture and to-task`, async ({ browser }) => {
      const context = await browser.newContext({ viewport, colorScheme })
      await mockSessionCookie(context, 'manager')
      const page = await context.newPage()
      await mockNotesApi(page)

      await page.goto('/manager/notes')
      await setFullInterfaceScale(page)
      await expect(page.getByRole('heading', { name: 'Ghi chú nhanh' })).toBeVisible()
      await expect(page.getByText('Hỏi giá phân bón của đại lý ở Bảo Lộc')).toBeVisible()
      await shootLayout(page, 'quick-notes', 'list')
      await expectNoOverflow(page)

      // Keyboard only: Tab walks to the box, typing fills it, Ctrl+Enter saves, and the box is empty afterwards.
      const box = page.getByLabel('Ghi chú mới')
      await tabTo(page, box)
      await page.keyboard.type('Ghi chú mới')
      const posted = page.waitForRequest((request) => request.url().includes('/api/workspace/notes') && request.method() === 'POST')
      await page.keyboard.press('Control+Enter')
      expect((await posted).postDataJSON()).toEqual({ content: 'Ghi chú mới', tags: [] })
      await expect(box).toHaveValue('')
      await expectNoOverflow(page)

      // Tab reaches the opener, Enter opens the dialog, Tab walks its fields, Shift+Tab steps back, Escape closes and returns focus.
      const opener = page.getByRole('button', { name: 'Chuyển thành việc' }).first()
      await tabTo(page, opener)
      await page.keyboard.press('Enter')
      const dialog = page.getByRole('dialog', { name: 'Chuyển thành việc' })
      await expect(dialog).toBeVisible()
      await tabTo(page, dialog.getByLabel('Tên việc'))
      await page.keyboard.type('Gọi đại lý')
      await tabTo(page, dialog.getByLabel('Phải làm'))
      await page.keyboard.press('Space')
      await expect(dialog.getByLabel('Phải làm')).toBeChecked()
      await tabTo(page, dialog.getByLabel('Xong khi'))
      await page.keyboard.type('Đã có báo giá')
      await page.keyboard.press('Shift+Tab')
      await expect(dialog.getByLabel('Xong khi')).not.toBeFocused()
      await shootLayout(page, 'quick-notes', 'to-task-dialog')
      await expectNoOverflow(page)
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      await expect(opener).toBeFocused()

      await context.close()
    })
  }
}
