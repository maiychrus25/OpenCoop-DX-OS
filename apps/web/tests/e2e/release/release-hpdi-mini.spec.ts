// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Release Acceptance probe of HPDI-Mini (WP03-05), run by project `release` against the release stack whose web was recreated with
// DXOS_HPDI_ASSESSMENT=1 (see the workflow step before it). A manager of a cooperative with no pack starts a round, answers P 20, D 10, I 10,
// closes the round and exports the CSV; the spec also leaves 18 screenshots (3 widths x light/dark x empty card, open wizard, result) for a person to look at.
// ASSUMES A FRESH STACK: the cooperative HM is created here (platform admin route, as release-auth.spec.ts does), so it starts with no snapshot. A second run on
// the same stack meets a result that is not stale and the product then offers no new round (Tech Lead ruling 47); nothing is deleted to get around that.
// The second describe (tag @switch-off) is run by the workflow after the web is recreated WITHOUT the switch: the state route must answer 404 for the signed-in manager.
// Requests made through page.request (the CSV download, the off-state call) are not seen by the tea-path recorder, which watches the browser's own traffic.
import fs from 'node:fs'
import { test, expect, type Browser, type Page } from '@playwright/test'
import { ADMIN_USERNAME, findUsers, loginAs, releasePassword, settleTemporaryPassword } from './release-helpers'
import { HPDI_MINI_SELF_ASSESSMENT_LABEL_VI, HPDI_RADAR_AXIS_MAX } from '../../../src/domain/hpdi/hpdi-mini'
import { packForPath } from '../../../src/domain/packs/pack-paths'

const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
// A cooperative of its own with no pack (a created cooperative starts with enabled_packs = []); the workflow reads its snapshot by this code.
const COOP = { code: 'HM', name: 'HTX HM Release Acceptance', managerPhone: '0900000300', managerName: 'Quản Lý HM' }
const SHOT_DIR = 'test-results/hpdi-mini'
const VIEWPORTS = [{ width: 1280, height: 800 }, { width: 1440, height: 900 }, { width: 390, height: 844 }]
const SCHEMES = ['light', 'dark'] as const
const MIN_TOUCH_PX = 44

/** The manager signs in once; the account exists after this (created by the platform admin, temporary password settled as release-auth.spec.ts does). */
async function ensureManager(browser: Browser) {
  const [existing] = await findUsers(COOP.managerPhone)
  if (!existing) {
    const admin = await (await browser.newContext({ baseURL: BASE_URL })).newPage()
    await loginAs(admin, ADMIN_USERNAME, releasePassword(), 'platform_admin')
    const res = await admin.request.post('/api/platform/htx', {
      data: { htx_code: COOP.code, name: COOP.name, manager: { fullName: COOP.managerName, phone: COOP.managerPhone, pin: releasePassword() } },
    })
    expect(res.status(), `create ${COOP.code}`).toBe(201)
    await admin.context().close()
  }
  const [user] = await findUsers(COOP.managerPhone)
  if (user.requiredActions?.includes('UPDATE_PASSWORD')) await settleTemporaryPassword(COOP.managerPhone)
}

test.describe('HPDI-Mini switch on', () => {
  test.describe.configure({ mode: 'serial' })
  let page: Page
  let managerId = ''
  const apiPaths: string[] = []

  test.beforeAll(async ({ browser }) => {
    await ensureManager(browser)
    managerId = (await findUsers(COOP.managerPhone))[0].id
    page = await (await browser.newContext({ baseURL: BASE_URL, viewport: VIEWPORTS[0] })).newPage()
    page.on('request', (request) => {
      const { pathname } = new URL(request.url())
      if (pathname.startsWith('/api/')) apiPaths.push(pathname)
    })
    await loginAs(page, COOP.managerPhone, releasePassword(), 'manager')
    fs.mkdirSync(SHOT_DIR, { recursive: true })
  })
  test.afterAll(async () => {
    await page?.context().close()
  })

  /** Every viewport in both schemes on the same page and session: overflow check, optional close-control size, and one full-page screenshot each. */
  async function lookAt(state: 'empty' | 'wizard' | 'result') {
    for (const viewport of VIEWPORTS) {
      for (const scheme of SCHEMES) {
        await page.setViewportSize(viewport)
        await page.emulateMedia({ colorScheme: scheme })
        await page.evaluate(() => document.fonts.ready)
        const widths = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }))
        expect(widths.scroll, `horizontal overflow, ${state} ${viewport.width} ${scheme}: ${JSON.stringify(widths)}`).toBeLessThanOrEqual(widths.client)
        if (state === 'wizard') {
          const box = await page.getByRole('dialog').getByRole('button', { name: 'Đóng' }).boundingBox()
          expect(box, `close control is rendered, ${viewport.width} ${scheme}`).not.toBeNull()
          expect(box!.width, `close control width, ${viewport.width} ${scheme}`).toBeGreaterThanOrEqual(MIN_TOUCH_PX)
          expect(box!.height, `close control height, ${viewport.width} ${scheme}`).toBeGreaterThanOrEqual(MIN_TOUCH_PX)
        }
        await page.screenshot({ path: `${SHOT_DIR}/${state}-${viewport.width}-${scheme}.png`, fullPage: true })
      }
    }
  }

  test('the empty card, then a round: P 20, D 10, I 10 closed gives H 60, level 2', async () => {
    await page.goto('/manager/dashboard')
    // Text of HpdiMiniCard.tsx for a cooperative with no assessment.
    await expect(page.getByText('Chưa đánh giá', { exact: true })).toBeVisible()
    await expect(page.getByText('Chưa có lần tự đánh giá nào cho hợp tác xã.')).toBeVisible()
    await expect(page.getByText(HPDI_MINI_SELF_ASSESSMENT_LABEL_VI, { exact: true }).first()).toBeVisible()
    await lookAt('empty')

    await page.getByRole('button', { name: 'Bắt đầu tự đánh giá' }).click()
    await expect(page.getByText('Đang thu ý kiến: 0/3 vai đã trả lời')).toBeVisible()

    await page.getByRole('button', { name: 'Trả lời tự đánh giá' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await lookAt('wizard')
    await page.setViewportSize(VIEWPORTS[0])
    await page.locator('input[name="answer-P"][value="20"]').check()
    await page.locator('input[name="answer-D"][value="10"]').check()
    await page.locator('input[name="answer-I"][value="10"]').check()
    await page.getByRole('button', { name: 'Gửi câu trả lời' }).click()
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(page.getByText('Đang thu ý kiến: 1/3 vai đã trả lời')).toBeVisible()

    await page.getByRole('button', { name: 'Xem và chốt kết quả' }).click()
    await page.locator('input[name="pick-P"][value="20"]').check()
    await page.locator('input[name="pick-D"][value="10"]').check()
    await page.locator('input[name="pick-I"][value="10"]').check()
    await page.getByRole('button', { name: 'Chốt kết quả' }).click()
    await expect(page.getByRole('dialog')).toBeHidden()

    await expect(page.getByText('Mức 2', { exact: true })).toBeVisible()
    await expect(page.getByText(`H: 60 (trục tối đa ${HPDI_RADAR_AXIS_MAX.H})`)).toBeVisible()
    await expect(page.getByText(HPDI_MINI_SELF_ASSESSMENT_LABEL_VI, { exact: true }).first()).toBeVisible()
    await lookAt('result')
  })

  test('the CSV export is a file of the route, and holds no user id', async () => {
    const href = await page.getByRole('link', { name: 'Tải CSV' }).getAttribute('href')
    expect(href).toMatch(/^\/api\/assessments\/hpdi-mini\/snapshots\/[^/]+\/export\.csv$/)
    const res = await page.request.get(href!)
    expect(res.status()).toBe(200)
    expect(res.headers()['content-type']).toContain('text/csv')
    expect(res.headers()['content-disposition']).toMatch(/^attachment; filename="hpdi-mini-\d{4}-\d{2}-\d{2}\.csv"$/)
    const body = await res.text()
    expect(body).toContain('hpdi-mini@1.0.0')
    expect(body, 'the file names no user id').not.toContain(managerId)
  })

  test('no request of the whole flow went to a path of the tea pack', async () => {
    expect(apiPaths.length, 'the recorder saw the flow').toBeGreaterThan(0)
    expect(apiPaths.filter((pathname) => packForPath(pathname) === 'tea-core')).toEqual([])
  })
})

// The workflow runs this alone (--grep @switch-off) after recreating the web without DXOS_HPDI_ASSESSMENT.
test.describe('HPDI-Mini switch off @switch-off', () => {
  test('the state route answers 404 for the signed-in manager', async ({ browser }) => {
    const page = await (await browser.newContext({ baseURL: BASE_URL })).newPage()
    await loginAs(page, COOP.managerPhone, releasePassword(), 'manager')
    expect((await page.request.get('/api/assessments/hpdi-mini')).status()).toBe(404)
    await page.context().close()
  })
})
