// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Release Acceptance probe of HPDI-Mini (WP03-05), run by project `release` against the release stack whose web was recreated with
// DXOS_HPDI_ASSESSMENT=1 (see the workflow step before it). A manager of a cooperative with no pack starts a round, answers P 20, D 10, I 10,
// closes the round and exports the CSV; the spec also leaves 24 screenshots (3 widths x light/dark x empty card, open wizard, open review table, result) for a person to look at.
// ASSUMES A FRESH STACK: the cooperative HM is created here (platform admin route, as release-auth.spec.ts does), so it starts with no snapshot. A second run on
// the same stack meets a result that is not stale and the product then offers no new round (Tech Lead ruling 47); nothing is deleted to get around that.
// The second describe (tag @switch-off) is run by the workflow after the web is recreated WITHOUT the switch: the state route must answer 404 for the signed-in manager.
// The recorder sees the browser's own requests to /api/ only: not page.request calls (the CSV download, the state calls), not server-side reads, not page navigations.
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
  let snapshotId = ''
  const calls: { method: string; pathname: string }[] = []

  test.beforeAll(async ({ browser }) => {
    await ensureManager(browser)
    managerId = (await findUsers(COOP.managerPhone))[0].id
    page = await (await browser.newContext({ baseURL: BASE_URL, viewport: VIEWPORTS[0] })).newPage()
    page.on('request', (request) => {
      const { pathname } = new URL(request.url())
      if (pathname.startsWith('/api/')) calls.push({ method: request.method(), pathname })
    })
    await loginAs(page, COOP.managerPhone, releasePassword(), 'manager')
    fs.mkdirSync(SHOT_DIR, { recursive: true })
  })
  test.afterAll(async () => {
    await page?.context().close()
  })

  /**
   * At rest: no CSS transition or animation is running or pending for three animation frames in a row, counted from this call (a transition can start one frame
   * after a viewport or colour-scheme change, so a single empty look is not enough). An animation that never ends fails this wait after 15 s: that is a finding.
   */
  async function waitForRest() {
    await page.evaluate(() => { (window as unknown as { __quietFrames: number }).__quietFrames = 0 })
    await page.waitForFunction(() => {
      const holder = window as unknown as { __quietFrames: number }
      const busy = document.getAnimations().some((animation) => animation.playState === 'running' || animation.pending)
      holder.__quietFrames = busy ? 0 : holder.__quietFrames + 1
      return holder.__quietFrames >= 3
    }, undefined, { polling: 'raf', timeout: 15_000 })
  }

  /** Every viewport in both schemes on the same page and session: overflow check, with a dialog open the size of its close control, the dialog's own box and content, and one full-page screenshot each. */
  async function lookAt(state: 'empty' | 'wizard' | 'review' | 'result') {
    for (const viewport of VIEWPORTS) {
      for (const scheme of SCHEMES) {
        await page.setViewportSize(viewport)
        await page.emulateMedia({ colorScheme: scheme })
        await page.evaluate(() => document.fonts.ready)
        await waitForRest()
        const widths = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }))
        expect(widths.scroll, `horizontal overflow, ${state} ${viewport.width} ${scheme}: ${JSON.stringify(widths)}`).toBeLessThanOrEqual(widths.client)
        if (state === 'wizard' || state === 'review') {
          const dialog = page.getByRole('dialog')
          const box = await dialog.getByRole('button', { name: 'Đóng', exact: true }).boundingBox()
          expect(box, `close control is rendered, ${state} ${viewport.width} ${scheme}`).not.toBeNull()
          expect(box!.width, `close control width, ${state} ${viewport.width} ${scheme}`).toBeGreaterThanOrEqual(MIN_TOUCH_PX)
          expect(box!.height, `close control height, ${state} ${viewport.width} ${scheme}`).toBeGreaterThanOrEqual(MIN_TOUCH_PX)
          // The overlay is position: fixed, so the document check above never sees the dialog: measure the dialog and its scrolling content (the last child, Modal.module.css .content).
          const own = await dialog.evaluate((element) => {
            const rect = element.getBoundingClientRect()
            const content = element.lastElementChild as HTMLElement
            return { left: rect.left, right: rect.right, inner: window.innerWidth, contentScroll: content.scrollWidth, contentClient: content.clientWidth }
          })
          expect(own.left, `dialog left edge, ${state} ${viewport.width} ${scheme}: ${JSON.stringify(own)}`).toBeGreaterThanOrEqual(0)
          expect(own.right, `dialog right edge, ${state} ${viewport.width} ${scheme}: ${JSON.stringify(own)}`).toBeLessThanOrEqual(own.inner)
          expect(own.contentScroll, `dialog content overflows horizontally, ${state} ${viewport.width} ${scheme}: ${JSON.stringify(own)}`).toBeLessThanOrEqual(own.contentClient)
        }
        if (state === 'review') {
          // Review table: no word of any cell is split across lines (each word's rects share one top), each column header stays on one line,
          // and the wrapper of the table does not scroll sideways. Proves those three things and nothing about colour or wording.
          const table = await page.getByRole('dialog').locator('table').evaluate((element) => {
            const lineTops = (range: Range) => new Set(Array.from(range.getClientRects()).filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top)))
            const cells = Array.from(element.querySelectorAll('th, td')).map((cell) => {
              const brokenWords: string[] = []
              const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT)
              for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
                const pattern = /\S+/g
                for (let match = pattern.exec(node.data); match; match = pattern.exec(node.data)) {
                  const range = document.createRange()
                  range.setStart(node, match.index)
                  range.setEnd(node, match.index + match[0].length)
                  if (lineTops(range).size > 1) brokenWords.push(match[0])
                }
              }
              const whole = document.createRange()
              whole.selectNodeContents(cell)
              return {
                text: cell.textContent ?? '',
                header: cell.closest('thead') !== null,
                roleRow: cell.tagName === 'TH' && cell.getAttribute('scope') === 'row' && cell.closest('tbody') !== null,
                lines: lineTops(whole).size,
                brokenWords,
              }
            })
            const wrap = element.parentElement as HTMLElement
            return { cells, wrapScroll: wrap.scrollWidth, wrapClient: wrap.clientWidth }
          })
          expect(table.cells.filter(cell => cell.header).length, `the four header cells, review ${viewport.width} ${scheme}`).toBeGreaterThanOrEqual(4)
          expect(table.cells.filter(cell => cell.roleRow).length, `at least one role row, review ${viewport.width} ${scheme}`).toBeGreaterThanOrEqual(1)
          for (const cell of table.cells) {
            expect(cell.brokenWords.length, `cell "${cell.text}" breaks inside a word: ${cell.brokenWords.join(' | ') || 'none'}, review ${viewport.width} ${scheme}`).toBe(0)
            if (cell.header) expect(cell.lines, `header "${cell.text}" stays on one line, review ${viewport.width} ${scheme}`).toBe(1)
          }
          expect(table.wrapScroll, `review table wrapper scrolls sideways, scrollWidth ${table.wrapScroll}, clientWidth ${table.wrapClient}, ${viewport.width} ${scheme}`).toBeLessThanOrEqual(table.wrapClient)
        }
        await page.screenshot({ path: `${SHOT_DIR}/${state}-${viewport.width}-${scheme}.png`, fullPage: true })
      }
    }
  }

  test('the empty card, then a round: P 20, D 10, I 10 closed gives H 60, level 2', async () => {
    await page.goto('/manager/dashboard')
    // Text of HpdiMiniCard.tsx for a cooperative with no assessment.
    await expect(page.getByText('Chưa đánh giá', { exact: true })).toBeVisible()
    await expect(page.getByText('Chưa có lần tự đánh giá nào cho hợp tác xã.', { exact: true })).toBeVisible()
    await expect(page.getByText(HPDI_MINI_SELF_ASSESSMENT_LABEL_VI, { exact: true })).toHaveCount(1)
    await expect(page.getByText(HPDI_MINI_SELF_ASSESSMENT_LABEL_VI, { exact: true })).toBeVisible()
    // Printed by CoreDashboard.tsx only (the tea dashboard also shows the Mini card, so the card does not prove the cooperative has no pack).
    await expect(page.getByText('Chưa có ứng dụng nào đưa số liệu lên đây.', { exact: true })).toBeVisible()
    await lookAt('empty')

    await page.getByRole('button', { name: 'Bắt đầu tự đánh giá', exact: true }).click()
    await expect(page.getByText('Đang thu ý kiến: 0/3 vai đã trả lời', { exact: true })).toBeVisible()

    await page.getByRole('button', { name: 'Trả lời tự đánh giá', exact: true }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await lookAt('wizard')
    await page.setViewportSize(VIEWPORTS[0])
    await page.locator('input[name="answer-P"][value="20"]').check()
    await page.locator('input[name="answer-D"][value="10"]').check()
    await page.locator('input[name="answer-I"][value="10"]').check()
    await page.getByRole('button', { name: 'Gửi câu trả lời', exact: true }).click()
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(page.getByText('Đang thu ý kiến: 1/3 vai đã trả lời', { exact: true })).toBeVisible()

    await page.getByRole('button', { name: 'Xem và chốt kết quả', exact: true }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await lookAt('review')
    await page.setViewportSize(VIEWPORTS[0])
    await page.locator('input[name="pick-P"][value="20"]').check()
    await page.locator('input[name="pick-D"][value="10"]').check()
    await page.locator('input[name="pick-I"][value="10"]').check()
    await page.getByRole('button', { name: 'Chốt kết quả', exact: true }).click()
    await expect(page.getByRole('dialog')).toBeHidden()

    await expect(page.getByText('Mức 2', { exact: true })).toBeVisible()
    await expect(page.getByText(`H: 60 (trục tối đa ${HPDI_RADAR_AXIS_MAX.H})`, { exact: true })).toBeVisible()
    await expect(page.getByText(HPDI_MINI_SELF_ASSESSMENT_LABEL_VI, { exact: true })).toHaveCount(1)
    await expect(page.getByText(HPDI_MINI_SELF_ASSESSMENT_LABEL_VI, { exact: true })).toBeVisible()
    await lookAt('result')
  })

  test('the CSV export is a file of the route, and holds no user id', async () => {
    const href = await page.getByRole('link', { name: 'Tải CSV', exact: true }).getAttribute('href')
    const linkMatch = /^\/api\/assessments\/hpdi-mini\/snapshots\/([^/]+)\/export\.csv$/.exec(href ?? '')
    expect(linkMatch, 'the CSV link has the shape of the route').not.toBeNull()
    snapshotId = linkMatch![1]
    const res = await page.request.get(href!)
    expect(res.status()).toBe(200)
    expect(res.headers()['content-type']).toContain('text/csv')
    expect(res.headers()['content-disposition']).toMatch(/^attachment; filename="hpdi-mini-\d{4}-\d{2}-\d{2}\.csv"$/)
    const body = await res.text()
    expect(body).toContain('hpdi-mini@1.0.0')
    // hpdi-mini-csv.ts: never a user id, a name or a phone number; the snapshot id is not in the file either.
    for (const [what, value] of [['user id', managerId], ['snapshot id', snapshotId], ['phone', COOP.managerPhone], ['name', COOP.managerName]]) {
      expect(body, `the file holds no ${what}`).not.toContain(value)
    }
  })

  test('with the switch on the state route answers 200 for the signed-in manager (the contrast of the off-state 404)', async () => {
    expect((await page.request.get('/api/assessments/hpdi-mini')).status()).toBe(200)
  })

  test('the HPDI-Mini writes of the flow were recorded, and no request went to a path of the tea pack', async () => {
    const writes = calls.filter((call) => call.method !== 'GET' && call.pathname.startsWith('/api/assessments/hpdi-mini')).map((call) => `${call.method} ${call.pathname}`)
    expect(writes).toHaveLength(3)
    expect(writes[0]).toBe('POST /api/assessments/hpdi-mini')
    expect(writes[1]).toMatch(/^PUT \/api\/assessments\/hpdi-mini\/[^/]+\/response$/)
    expect(writes[2]).toMatch(/^POST \/api\/assessments\/hpdi-mini\/[^/]+\/submit$/)
    expect(calls.filter((call) => packForPath(call.pathname) === 'tea-core')).toEqual([])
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
