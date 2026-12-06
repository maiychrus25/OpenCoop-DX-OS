// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// My Work (WP06-03) at 390 x 844 and 1440 x 900, light and dark: a pilot step task shows "Xem quy trình mẫu"; Tab and Enter follow
// it to the sample SOP page, which says it is a sample. No page-level overflow on either page. The session is forged and the task API
// is mocked.
//
// The CI job "Wave 6 Layout Screens" runs it with the switch on. By hand: both pages look up the tenant in the database, which a bare
// machine does not have: run it only where the dev server can reach one.
// Command (from apps/web, with the switch on for the dev server Playwright starts):
//   DXOS_SOP_LINK=1 npx playwright test tests/e2e/layout/sop-link.spec.ts

import { test, expect, type Locator, type Page } from '@playwright/test'
import { expectNoOverflow } from '../helpers/app-kit'
import { shootLayout } from '../helpers/layout-shot'
import { mockSessionCookie } from '../helpers/forged-session'
import { setFullInterfaceScale } from '../helpers/workspace-menu'

const SAMPLE_BANNER = 'Quy trình mẫu (dữ liệu minh hoạ). Chưa phải quy trình chính thức của hợp tác xã.'

/** A local day `days` after today, as the page reads due dates (YYYY-MM-DD), so the task is never overdue on the day the spec runs. */
function dayAfterToday(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() + days)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

const pilotTask = {
  id: 't4',
  title_vi: 'Cân, lập phiếu: cân búp tươi của hộ mẫu và lập phiếu thu mua đủ khối lượng, tỉ lệ trừ và giá',
  note_vi: null,
  due_date: dayAfterToday(3),
  status: 'open',
  assignee_ref: 'user:manager-user-id',
  assignee_name: 'Quản lý',
  source_kind: 'pilot.S4',
  source_session_id: null,
  conversation_href: null,
  created_at: '2026-12-04T00:00:00Z',
  outcome_vi: null,
  needs_acceptance: false,
  submitted_at: null,
  awaiting_acceptance: false,
  acceptance_degraded: null,
  no_acceptor: null,
  source_ref: null,
}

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

/** Answers every staff-task route the tasks page calls. The switch DXOS_STAFF_TASK_HANDOVER is on in the CI job, so the manager panel also asks for orphans. */
async function mockTaskApi(page: Page) {
  await page.route(/\/api\/staff-tasks/, async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/staff-tasks' && request.method() === 'GET') return route.fulfill({ json: { tasks: [pilotTask] } })
    if (path === '/api/staff-tasks/orphans') return route.fulfill({ json: { orphans: [] } })
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_MOCKED', message: 'Không có trong bản mẫu.' } } })
  })
}

for (const viewport of viewports) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`sample SOP link at ${viewport.width}x${viewport.height} in ${colorScheme}: keyboard to the sample page`, async ({ browser }) => {
      const context = await browser.newContext({ viewport, colorScheme })
      await mockSessionCookie(context, 'manager')
      const page = await context.newPage()
      await mockTaskApi(page)

      await page.goto('/manager/tasks')
      await setFullInterfaceScale(page)
      const link = page.getByRole('link', { name: 'Xem quy trình mẫu' })
      await expect(link).toBeVisible()
      // The link is a touch target: at least 44 px tall.
      expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await expect(link).toHaveAttribute('href', '/manager/tasks/sop/SOP-WEIGHING-RECEIPT')
      await shootLayout(page, 'sop-link', 'my-work')
      await expectNoOverflow(page)

      // Keyboard only: Tab reaches the link, Enter follows it.
      await tabTo(page, link)
      await page.keyboard.press('Enter')
      await page.waitForURL('**/manager/tasks/sop/SOP-WEIGHING-RECEIPT')
      await expect(page.getByRole('heading', { level: 1, name: 'Quy trình cân búp tươi và lập phiếu thu mua' })).toBeVisible()
      await expect(page.getByText(SAMPLE_BANNER)).toBeVisible()
      await expect(page.getByRole('link', { name: 'Quay lại Việc của tôi' })).toBeVisible()
      // The numbers show only when the first step is a list item and its list is decimal.
      const firstStep = page.getByRole('listitem').filter({ hasText: 'Chọn đúng HTX và đúng hộ nông dân' })
      await expect(firstStep).toBeVisible()
      const marker = await firstStep.evaluate((element) => ({
        display: getComputedStyle(element).display,
        listStyleType: getComputedStyle(element).listStyleType,
      }))
      expect(marker).toEqual({ display: 'list-item', listStyleType: 'decimal' })
      await shootLayout(page, 'sop-link', 'sop-page')
      await expectNoOverflow(page)
    })
  }
}
