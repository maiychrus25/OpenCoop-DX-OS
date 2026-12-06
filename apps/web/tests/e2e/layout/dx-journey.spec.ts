// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// DX Journey screen (WP10-02): layout at 390 x 844 and 1440 x 900, light and dark, and the pain form by keyboard.
// The CI job "Wave 6 Layout Screens" runs it with the switch on. By hand: Command (from apps/web, with DXOS_DX_JOURNEY=1 for the dev server):
//   npx playwright test tests/e2e/layout/dx-journey.spec.ts --project=chromium --no-deps
// The pages look up the session and the tenant in the database, so they cannot render without one; the API is mocked here.
import { expect, test } from '@playwright/test'
import { expectNoOverflow } from '../helpers/app-kit'
import { shootLayout } from '../helpers/layout-shot'
import { mockSessionCookie } from '../helpers/forged-session'
import { setFullInterfaceScale } from '../helpers/workspace-menu'

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]

const ASSESSMENT = {
  id: 'r-a1', htxCode: 'TC', cycleNo: 1, seq: 1, recordedAt: '2026-12-01T03:00:00.000Z', recordedBy: 'manager-user-id', dataStatus: 'real', stage: 'assessment',
  assessmentSnapshotId: 's-1', formulaVersion: 'hpdi-formula@1.0.0', miniVersion: 'hpdi-mini@1.0.0',
  assessmentLabelVi: 'Mức HPDI-Mini (tự đánh giá)', warningVi: 'Tự đánh giá nhanh — không phải DTI/HPDI thực chứng', isOfficialScore: false,
}

const overview = (stage: 'assessment' | 'pain') => ({
  data: {
    cycleNo: 1,
    stage,
    records: [ASSESSMENT],
    current: {
      owner: null, ownerName: null, backup: null, backupName: null, sponsor: null, sponsorName: null, goal: null, metric: null, nextAction: null,
    },
    reviewDue: false,
    gate: {
      expansionAllowed: false,
      reasons: ['BASELINE_NOT_REAL', 'AFTER_NOT_REAL', 'P_EVIDENCE_NOT_VERIFIED', 'D_EVIDENCE_NOT_VERIFIED'],
      remedy: 'strengthen_process',
      baselineStatus: 'insufficient_evidence',
      afterStatus: 'insufficient_evidence',
      evidence: { P: 'missing', D: 'missing' },
    },
    blockers: [],
    earlier: { records: [], more: false },
  },
})

const choices = {
  data: {
    people: [{ userId: 'officer-user-id', name: 'Bình', role: 'officer' }],
    goals: [{ key: 'harvest', labelVi: 'Thu hoạch đúng hạn' }],
    tasks: [{ id: 't-1', titleVi: 'Sửa cân', assigneeName: 'Bình', status: 'open', goalKey: 'harvest' }],
    tasksPartial: false,
  },
}

test.describe('DX Journey screen layout', () => {
  for (const viewport of VIEWPORTS) {
    for (const colorScheme of ['light', 'dark'] as const) {
      test(`${viewport.width} px, ${colorScheme}: the journey reads and the page does not overflow`, async ({ browser }) => {
        const context = await browser.newContext({ viewport, colorScheme, serviceWorkers: 'block' })
        const page = await context.newPage()
        await mockSessionCookie(context, 'manager')
        await page.route('**/api/dx-journey', (route) => route.fulfill({ json: overview('assessment') }))
        await page.route('**/api/dx-journey/choices', (route) => route.fulfill({ json: choices }))
        await page.goto('/manager/dx-journey')
        await setFullInterfaceScale(page)
        await expect(page.getByRole('heading', { name: 'Hành trình chuyển đổi số' }).first()).toBeVisible()
        await expect(page.getByText('Mức HPDI-Mini (tự đánh giá)')).toBeVisible()
        await shootLayout(page, 'dx-journey', 'journey')
        await expectNoOverflow(page)
        await context.close()
      })

      test(`${viewport.width} px, ${colorScheme}: the quick win form reads the choices and the page does not overflow`, async ({ browser }) => {
        const context = await browser.newContext({ viewport, colorScheme, serviceWorkers: 'block' })
        const page = await context.newPage()
        await mockSessionCookie(context, 'manager')
        await page.route('**/api/dx-journey', (route) => route.fulfill({ json: overview('pain') }))
        await page.route('**/api/dx-journey/choices', (route) => route.fulfill({ json: choices }))
        await page.goto('/manager/dx-journey')
        await setFullInterfaceScale(page)
        const form = page.getByRole('form', { name: 'Ghi việc thắng nhanh' })
        await expect(form).toBeVisible()
        await form.getByLabel('Người phụ trách').selectOption('officer-user-id')
        await form.getByLabel('Mục tiêu').selectOption('harvest')
        await form.getByLabel('Việc tiếp theo').selectOption('t-1')
        await expect(form.getByRole('button', { name: 'Ghi việc thắng nhanh' })).toBeEnabled()
        await shootLayout(page, 'dx-journey', 'quick-win-form')
        await expectNoOverflow(page)
        await context.close()
      })
    }
  }

  test('the pain form is operable by keyboard and posts the contract body', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })
    const page = await context.newPage()
    await mockSessionCookie(context, 'manager')
    let stage: 'assessment' | 'pain' = 'assessment'
    let posted: unknown = null
    await page.route('**/api/dx-journey', (route) => route.fulfill({ json: overview(stage) }))
    await page.route('**/api/dx-journey/records', async (route) => {
      posted = route.request().postDataJSON()
      stage = 'pain'
      await route.fulfill({ status: 201, json: { data: ASSESSMENT } })
    })
    await page.route('**/api/dx-journey/choices', (route) => route.fulfill({ json: choices }))
    await page.goto('/manager/dx-journey')
    await setFullInterfaceScale(page)

    await page.getByLabel('Điểm nghẽn', { exact: true }).focus()
    await page.keyboard.type('Sai lệch phiếu cân')
    await page.keyboard.press('Tab')
    await page.keyboard.type('Tỷ lệ sai lệch')
    await page.keyboard.press('Tab')
    await page.keyboard.type('%')
    await page.keyboard.press('Tab')
    await page.keyboard.type('30')
    await page.keyboard.press('Tab')
    await page.keyboard.type('Sổ cân')
    // The data status select, then the baseline (disabled while it says "chưa đủ dữ liệu", so skipped), then the stop criteria.
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await page.keyboard.type('Dừng nếu vẫn sai')
    await page.keyboard.press('Tab')
    await page.getByLabel('Người bảo trợ', { exact: true }).focus()
    await page.keyboard.press('ArrowDown')
    await page.getByRole('button', { name: 'Ghi điểm nghẽn' }).focus()
    await page.keyboard.press('Enter')

    await expect.poll(() => posted).not.toBeNull()
    await shootLayout(page, 'dx-journey', 'pain-form-sent')
    expect(posted).toEqual({
      stage: 'pain', painVi: 'Sai lệch phiếu cân', metricNameVi: 'Tỷ lệ sai lệch', metricUnit: '%', metricWindowDays: 30, metricSourceVi: 'Sổ cân',
      baselineValue: null, dataStatus: 'insufficient_evidence', stopCriteriaVi: 'Dừng nếu vẫn sai', sponsorUserId: 'officer-user-id',
    })
    await context.close()
  })
})
