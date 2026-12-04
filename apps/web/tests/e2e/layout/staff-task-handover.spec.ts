// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// RUN BY HAND. The CI job "Wave 6 Layout Screens" runs it with the switch on. By hand, run it on a machine with the dev stack and its database, with the switch on:
//   DXOS_STAFF_TASK_HANDOVER=1 npx playwright test tests/e2e/layout/staff-task-handover.spec.ts --project=chromium
// The switch is read by the tasks page on the server, so it must be set for the dev server the config starts. The staff API routes are
// mocked here; the page itself still checks the tenant in the database (requireTenant), so the database must be up.

import { test, expect, type Page } from '@playwright/test'
import { mockSessionCookie } from '../helpers/forged-session'
import { setFullInterfaceScale } from '../helpers/workspace-menu'
import { expectNoOverflow } from '../helpers/app-kit'
import { shootLayout } from '../helpers/layout-shot'

const TITLE = 'Đối chiếu phiếu cân tuần 49 với sổ giấy của hộ mẫu, còn thiếu hai phiếu của tháng trước và cần xác nhận lại'

const task = {
  id: 't1',
  title_vi: TITLE,
  note_vi: null,
  due_date: '2026-12-03',
  status: 'in_progress',
  assignee_ref: 'user:u2',
  assignee_name: 'Bình',
  source_kind: 'harvest.approve',
  source_session_id: null,
  conversation_href: null,
  created_at: '2026-12-02T00:00:00Z',
  outcome_vi: null,
  needs_acceptance: false,
  submitted_at: null,
  awaiting_acceptance: false,
  acceptance_degraded: null,
  no_acceptor: null,
  source_ref: { kind: 'settlement', href: '/manager/settlements/p1' },
}

const assignees = {
  assignees: [
    { ref: 'user:u3', name: 'Cường', role: 'officer' },
    { ref: 'user:u2', name: 'Bình', role: 'officer' },
  ],
}

/** Answers every staff-task route the tasks page calls and records the bodies of the handovers. */
async function mockStaffApi(page: Page, handovers: unknown[]) {
  await page.route(/\/api\/staff-tasks/, async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/staff-tasks' && request.method() === 'GET') return route.fulfill({ json: { tasks: [task] } })
    if (path === '/api/staff-tasks/assignees') return route.fulfill({ json: assignees })
    if (path === '/api/staff-tasks/orphans') return route.fulfill({ json: { orphans: [] } })
    if (path === '/api/staff-tasks/t1/reassign' && request.method() === 'POST') {
      handovers.push(request.postDataJSON())
      return route.fulfill({ json: { task: { ...task, assignee_ref: 'user:u3', assignee_name: 'Cường' } } })
    }
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_MOCKED', message: 'Không có trong bản mẫu.' } } })
  })
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`reason dialog is reachable and operable by keyboard at ${viewport.width} px, ${colorScheme}`, async ({ browser }) => {
      const context = await browser.newContext({ viewport, colorScheme })
      await mockSessionCookie(context, 'manager', 'Manager User', 'manager-user-id')
      const page = await context.newPage()
      const handovers: unknown[] = []
      await mockStaffApi(page, handovers)

      await page.goto('/manager/tasks')
      await setFullInterfaceScale(page)
      await expect(page.getByRole('heading', { name: TITLE })).toBeVisible()
      await shootLayout(page, 'staff-task-handover', 'list')
      await expectNoOverflow(page)
      // The source link is a touch target: at least 44 px tall.
      const sourceLink = page.getByRole('link', { name: 'Mở quyết toán' })
      expect((await sourceLink.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)

      const trigger = page.getByRole('button', { name: 'Giao lại' }).first()
      await trigger.focus()
      await page.keyboard.press('Enter')
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      await shootLayout(page, 'staff-task-handover', 'dialog')
      await expectNoOverflow(page)

      // The reason is a radio group with no default; the confirm button waits for a person and a reason.
      const confirm = dialog.getByRole('button', { name: 'Giao lại' })
      await expect(confirm).toBeDisabled()
      await dialog.getByRole('combobox').selectOption('user:u3')
      await expect(confirm).toBeDisabled()
      const reason = dialog.getByRole('radio', { name: 'Quá tải, không đủ thời gian' })
      await reason.focus()
      await page.keyboard.press('Space')
      await expect(reason).toBeChecked()
      await expect(confirm).toBeEnabled()

      await confirm.focus()
      await page.keyboard.press('Enter')
      await expect(dialog).toBeHidden()
      expect(handovers).toEqual([{ assignee_ref: 'user:u3', reason_code: 'workload' }])

      // Escape closes an open dialog and gives the focus back to the button that opened it.
      await page.getByRole('button', { name: 'Giao lại' }).first().focus()
      await page.keyboard.press('Enter')
      await expect(page.getByRole('dialog')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toBeHidden()
      await expect(page.getByRole('button', { name: 'Giao lại' }).first()).toBeFocused()
      await expectNoOverflow(page)

      await context.close()
    })
  }
}
