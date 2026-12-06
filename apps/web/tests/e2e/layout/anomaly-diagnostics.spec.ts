// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Diagnostic drill-down screen (WP18-02): /manager/diagnostics at 390 x 844 and 1440 x 900, light and dark, with no page-level
// horizontal overflow, and the controls operable by keyboard. The API is mocked; the forged session is accepted only by the
// Playwright dev server.
//
// The CI job "Wave 6 Layout Screens" runs it with the switch on. By hand: It needs the anomaly switch on and a database for the session and tenant lookup:
//   DXOS_ANOMALY_DRILLDOWN=1 npx playwright test tests/e2e/layout/anomaly-diagnostics.spec.ts
// Without the database the page cannot render, so the spec fails at the first navigation. playwright.config.ts runs the
// `setup` project (auth.setup.ts, a real login) before the chromium project, so that stack must be up as well.

import { test, expect, type Page } from '@playwright/test'
import { mockSessionCookie } from '../helpers/forged-session'
import { setFullInterfaceScale } from '../helpers/workspace-menu'
import { expectNoOverflow } from '../helpers/app-kit'
import { shootLayout } from '../helpers/layout-shot'

const DRILLDOWN = {
  hypothesis_id: 'ticket.void_rate:2026-11-27..2026-12-03', kpi_id: 'ticket.void_rate', method_version: 1, htx_profile_id: 'htx-e2e',
  state: 'ok', data_status: 'synthetic', claim_level: 'diagnostic_correlation_only',
  observed: {
    numerator: 3, denominator: 40, current_value: 0.075, baseline_value: 0.05, baseline_n: 38, baseline_unavailable_reason: null,
    window: { from: '2026-11-27', to: '2026-12-03', time_zone: 'Asia/Ho_Chi_Minh' },
    baseline_window: { from: '2026-11-20', to: '2026-11-26', time_zone: 'Asia/Ho_Chi_Minh' },
  },
  correlated_drivers: [
    { dimension: 'created_by_id', value: 'u-1', count: 3, of: 20, rate: 0.15, baseline_count: 1, baseline_of: 19, baseline_rate: 0.053, share_of_delta: 0.6 },
    { dimension: 'void_reason', value: '(không ghi)', count: 2, of: null, rate: null, baseline_count: 0, baseline_of: null, baseline_rate: null, share_of_delta: null },
  ],
  confounders: ['Đổi nhân viên cân mới', 'Lỗi mạng làm bấm lại hoặc nhập lại phiếu', 'Cân điện tử chập chờn'],
  evidence_refs: [{ table: 'app_tea.fresh_leaf_tickets', ids: ['tk-1', 'tk-2', 'tk-3'] }],
  verification_action: { title_vi: 'Đối chiếu 3 phiếu hủy với sổ cân tay và xác nhận thao tác người cân', owner_role: 'accountant' },
}

const VIEWPORTS = [
  { name: '390', size: { width: 390, height: 844 } },
  { name: '1440', size: { width: 1440, height: 900 } },
]
const SCHEMES = ['light', 'dark'] as const

const PEOPLE = { owner_role: 'accountant', assignees: [{ ref: 'u-1', name: 'Nguyễn Thị Lan' }, { ref: 'u-2', name: 'Trần Văn Mai' }] }
const TASK = { proposal_status: 'executed', task: { id: 't-1', status: 'open', href: '/manager/tasks', assignee_name: 'Nguyễn Thị Lan' } }

// Every path the page can call is routed: GET, /assignees and /actions. Later routes win, so the specific ones follow the general one.
async function openScreen(page: Page, action: unknown = null) {
  await mockSessionCookie(page, 'manager')
  await page.route('**/api/anomaly/drilldown**', (route) => route.fulfill({ json: { data: { ...DRILLDOWN, action } } }))
  await page.route('**/api/anomaly/drilldown/assignees**', (route) => route.fulfill({ json: { data: PEOPLE } }))
  await page.route('**/api/anomaly/drilldown/actions', (route) => route.fulfill({ status: 200, json: { data: { hypothesis_id: DRILLDOWN.hypothesis_id, proposal: { id: 'p-1', status: 'executed' }, task: null } } }))
  await page.goto('/manager/diagnostics')
  await setFullInterfaceScale(page)
  await expect(page.getByRole('heading', { name: 'Phân tích chẩn đoán', level: 1 })).toBeVisible()
}

for (const viewport of VIEWPORTS) {
  for (const scheme of SCHEMES) {
    test.describe(`${viewport.name} ${scheme}`, () => {
      test.use({ viewport: viewport.size, colorScheme: scheme })

      test('the result fits the page without horizontal overflow', async ({ page }) => {
        await openScreen(page)
        await page.getByRole('button', { name: 'Xem' }).click()
        await expect(page.getByRole('heading', { name: 'Tỷ lệ hủy phiếu cân', level: 2 })).toBeVisible()
        await expect(page.getByText('7,5%')).toBeVisible()
        await shootLayout(page, 'anomaly-diagnostics', 'result')
        await expectNoOverflow(page)
      })

      test('the verification form fits the page and its controls are touchable', async ({ page }) => {
        await openScreen(page)
        await page.getByRole('button', { name: 'Xem' }).click()
        await page.getByRole('button', { name: 'Mở việc kiểm chứng' }).click()
        const select = page.getByLabel('Người phụ trách')
        await expect(select).toBeVisible()
        const submit = page.getByRole('button', { name: 'Giao việc' })
        const cancel = page.getByRole('button', { name: 'Hủy' })
        for (const control of [select, page.getByLabel('Hạn hoàn thành'), submit, cancel]) {
          const box = await control.boundingBox()
          expect(box).not.toBeNull()
          expect(box!.x).toBeGreaterThanOrEqual(0)
          expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.size.width)
        }
        for (const control of [select, submit, cancel]) expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44)
        await shootLayout(page, 'anomaly-verify', 'form')
        await expectNoOverflow(page)
      })

      test('a task that already exists is shown without a form and fits the page', async ({ page }) => {
        await openScreen(page, TASK)
        await page.getByRole('button', { name: 'Xem' }).click()
        await expect(page.getByText('Đã có việc kiểm chứng cho kỳ này.')).toBeVisible()
        await expect(page.getByText('Người phụ trách: Nguyễn Thị Lan')).toBeVisible()
        await expect(page.getByRole('link', { name: 'Mở Việc của tôi' })).toBeVisible()
        await shootLayout(page, 'anomaly-verify', 'task')
        await expectNoOverflow(page)
      })

      test('the controls work from the keyboard alone', async ({ page }) => {
        await openScreen(page)
        const requests: string[] = []
        page.on('request', (request) => {
          if (request.url().includes('/api/anomaly/drilldown')) requests.push(request.url())
        })
        const to = page.getByLabel('Đến ngày')
        await to.focus()
        // A native date input takes more than one Tab (its day, month and year stops keep focus on it); the first stop after it must be the button.
        const view = page.getByRole('button', { name: 'Xem' })
        for (let i = 0; i < 6 && (await to.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab')
        await expect(view).toBeFocused()
        await page.keyboard.press('Enter')
        await expect(page.getByRole('heading', { name: 'Tỷ lệ hủy phiếu cân', level: 2 })).toBeVisible()
        expect(requests).toHaveLength(1)
        expect(requests[0]).toContain('signal=ticket.void_rate')
        await shootLayout(page, 'anomaly-diagnostics', 'keyboard-result')
      })
    })
  }
}
