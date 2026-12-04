// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { test, expect } from '@playwright/test'
import { mockSessionCookie } from '../helpers/forged-session'
import { setFullInterfaceScale } from '../helpers/workspace-menu'
import { expectNoOverflow } from '../helpers/app-kit'
import { shootLayout } from '../helpers/layout-shot'

// The CI job "Wave 6 Layout Screens" runs it with the switch on. By hand it needs a running stack:
// What must be running: the web app on port 3100 (or E2E_BASE_URL) started with DXOS_ACTION_HUB=1 (the hub is off by default),
// and Postgres behind the manager dashboard, which renders the board on the server before the hub can show.
// The /api/action-hub answer is mocked in this spec, so the hub's own data is fixed; the board is not.
// Command, from apps/web:
//   DXOS_ACTION_HUB=1 npx playwright test tests/e2e/layout/action-hub.spec.ts
const item = (id: string, titleVi: string, action: string, href: string, goalLabelVi: string | null = null) => ({
  id, kind: 'task', titleVi, dueDate: '2026-12-03', overdue: true, ownerVi: 'An', goalKey: null, goalLabelVi, href, action, dataStatus: 'real', createdAt: null,
})
const hub = {
  role: 'manager',
  asOf: '2026-12-04T03:00:00.000Z',
  neutral: false,
  blocks: [
    { key: 'tasks_mine', state: 'ok', items: [item('t1', 'Gọi lại khách hỏi giá về vụ chè thu hoạch tháng này', 'start_task', '/manager/tasks', 'Mục tiêu sản lượng chè tươi vụ xuân năm 2026 của hợp tác xã')], partial: false },
    { key: 'tasks_to_accept', state: 'empty', items: [], partial: false },
    { key: 'proposals_to_decide', state: 'error', items: [], partial: false },
    { key: 'care_at_risk', state: 'not_applicable', items: [], partial: false },
    { key: 'board_alerts', state: 'not_applicable', items: [], partial: false },
  ],
  top: [item('t1', 'Gọi lại khách hỏi giá về vụ chè thu hoạch tháng này', 'start_task', '/manager/tasks', 'Mục tiêu sản lượng chè tươi vụ xuân năm 2026 của hợp tác xã')],
  kpis: [{
    id: 'member_payable_total_vnd', labelVi: 'Tổng phải trả xã viên', kind: 'lagging', value: '1235000', unit: 'VND', decisionVi: 'Cần chuẩn bị bao nhiêu tiền để trả xã viên?',
    ownerRoleVi: 'Kế toán', drillDownHref: '/manager/settlements', asOf: '2026-12-04T03:00:00.000Z', dataStatus: 'insufficient_evidence',
  }],
}

const sizes = [{ name: 'mobile', width: 390, height: 844 }, { name: 'desktop', width: 1440, height: 900 }]
const themes = ['light', 'dark'] as const

for (const size of sizes) {
  for (const theme of themes) {
    test(`the action hub fits at ${size.width} in ${theme} mode and the first top item takes the keyboard`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, colorScheme: theme })
      await mockSessionCookie(context, 'manager')
      await context.route('**/api/action-hub', (route) => route.fulfill({ json: { data: hub } }))
      const page = await context.newPage()
      await page.goto('/manager/dashboard')
      await setFullInterfaceScale(page)

      await expect(page.getByRole('heading', { name: 'Việc cần làm trước' })).toBeVisible()
      await expect(page.getByRole('alert').filter({ hasText: 'Chưa tải được mục này.' })).toBeVisible()
      await shootLayout(page, 'action-hub', 'board')
      await expectNoOverflow(page)

      const firstTop = page.getByRole('list', { name: 'Danh sách việc ưu tiên' }).getByRole('link').first()
      await expect(firstTop).toBeVisible()
      const box = await firstTop.boundingBox()
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)

      // Tab from the top of the page until the first top item has focus.
      let reached = false
      for (let i = 0; i < 60 && !reached; i++) {
        await page.keyboard.press('Tab')
        reached = await firstTop.evaluate((el) => el === document.activeElement)
      }
      expect(reached).toBe(true)

      await context.close()
    })
  }
}
