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

async function openScreen(page: Page) {
  await mockSessionCookie(page, 'manager')
  await page.route('**/api/anomaly/drilldown**', (route) => route.fulfill({ json: { data: DRILLDOWN } }))
  await page.goto('/manager/diagnostics')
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
