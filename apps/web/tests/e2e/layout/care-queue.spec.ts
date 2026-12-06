// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

/**
 * Care queue screen (WP09-03): 390 and 1440 wide, light and dark, no page-level horizontal overflow, and the pause dialog works from the keyboard.
 *
 * The CI job "Wave 6 Layout Screens" runs it with the switch on. By hand: Command, with the dev server started through playwright.config.ts:
 *   DXOS_CARE_TICKETS=true npx playwright test tests/e2e/layout/care-queue.spec.ts --project=chromium
 * (the switch must be on, or the pages answer 404).
 * The pages look up the session and the tenant in the database, which a machine without Postgres does not have: there the spec cannot pass.
 * The care API is mocked here; the forged session cookie works only against the Playwright dev server.
 */

import { test, expect, type Page } from '@playwright/test'
import { mockSessionCookie } from '../helpers/forged-session'
import { setFullInterfaceScale } from '../helpers/workspace-menu'
import { expectNoOverflow } from '../helpers/app-kit'
import { shootLayout } from '../helpers/layout-shot'

const SESSION_ID = '5f1c2a3e-0000-4000-8000-0000000000a1'
const TICKET = {
  id: '7a1c2a3e-0000-4000-8000-000000000001',
  sessionId: SESSION_ID,
  status: 'open',
  ownerUserId: 'manager-user-id',
  ownerName: 'Trưởng HTX',
  openedAt: '2026-12-03T02:00:00.000Z',
  closedAt: null,
  closeKind: null,
  pausedAt: null,
  topic: 'complaint',
  channel: 'telegram',
  customerLabel: 'Khách #a1',
  sla: {
    response: { state: 'warning', elapsedMinutes: 200, targetMinutes: 240 },
    resolution: { state: 'on_track', elapsedMinutes: 30, targetMinutes: 960 },
  },
  csat: { askedAt: null, score: null },
  dataStatus: 'real',
}
const SUMMARY = {
  open: 1,
  byTopic: { none: 0, complaint: 1, health: 0, needs_human: 0, timeout: 0, guard_refused: 0, send_failed: 0, staff_takeover: 0 },
  sla: { response: { warning: 1, breached: 0 }, resolution: { warning: 0, breached: 0 } },
  scanned: 1,
  partial: false,
  dataStatus: 'real',
}

const VIEWPORTS = [
  { name: 'mobile', viewport: { width: 390, height: 844 } },
  { name: 'desktop', viewport: { width: 1440, height: 900 } },
] as const

/** Mocks the two read routes and records the pause request. */
async function mockCareApi(page: Page, posted: { body?: unknown }[]) {
  await page.route('**/api/care/tickets/summary', (route) => route.fulfill({ json: { data: SUMMARY } }))
  await page.route('**/api/care/tickets/*/pause', async (route) => {
    posted.push({ body: route.request().postDataJSON() })
    await route.fulfill({ json: { data: { ok: true } } })
  })
  await page.route(/\/api\/care\/tickets\?/, (route) => route.fulfill({ json: { data: { items: [TICKET], nextCursor: null } } }))
}

for (const { name, viewport } of VIEWPORTS) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`care queue fits at ${name} width in ${colorScheme} mode`, async ({ browser }) => {
      const context = await browser.newContext({ viewport, colorScheme })
      await mockSessionCookie(context, 'manager')
      const page = await context.newPage()
      await mockCareApi(page, [])
      await page.goto('/manager/care-queue')
      await setFullInterfaceScale(page)
      await expect(page.getByRole('heading', { name: 'Phiếu chăm sóc', level: 1 })).toBeVisible()
      await expect(page.getByText('Khách #a1')).toBeVisible()
      await shootLayout(page, 'care-queue', 'queue')
      await expectNoOverflow(page)
      await context.close()
    })
  }
}

test('the pause dialog can be operated from the keyboard and closes with focus back on the ticket', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await mockSessionCookie(context, 'manager')
  const page = await context.newPage()
  const posted: { body?: unknown }[] = []
  await mockCareApi(page, posted)
  await page.goto('/manager/care-queue')
  await setFullInterfaceScale(page)
  await expect(page.getByText('Khách #a1')).toBeVisible()

  await page.getByRole('button', { name: 'Tạm dừng' }).focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Tạm dừng phiếu' })
  await expect(dialog).toBeVisible()
  await shootLayout(page, 'care-queue', 'pause-dialog')
  // Confirm is disabled until a reason is chosen.
  await expect(dialog.getByRole('button', { name: 'Tạm dừng' })).toBeDisabled()
  await dialog.getByRole('radio', { name: 'Đang chờ khách trả lời' }).focus()
  await page.keyboard.press('Space')
  await expect(dialog.getByRole('button', { name: 'Tạm dừng' })).toBeEnabled()
  await dialog.getByRole('button', { name: 'Tạm dừng' }).focus()
  await page.keyboard.press('Enter')

  await expect(page.getByText('Đã tạm dừng phiếu.')).toBeVisible()
  expect(posted).toEqual([{ body: { reason_code: 'waiting_customer' } }])
  await expect(dialog).toBeHidden()
  await expect(page.locator(`[data-ticket-id="${TICKET.id}"]`)).toBeFocused()
  await context.close()
})
