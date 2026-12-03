// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Release Acceptance W3-04 (release gate matrix rows 6 and 12), run by project `release` against the booted release stack.
// Needs the cooperatives and the TC manager of release-auth.spec.ts AND the rows of platform/tests/fixtures/release-lots.sql, which the
// workflow loads between the two spec runs (release-auth first, this spec second). Lots and certificates are fake fixture rows.
import { test, expect, type Browser, type Page } from '@playwright/test'
import { COOPS, loginAs, releasePassword } from './release-helpers'

test.describe.configure({ mode: 'serial' })

const NOT_FOUND_TITLE = 'Không tìm thấy dữ liệu'
const PRINT_BLOCKED = 'Xuất QR trước khi in tem'
const LOT = { draft: 'REL-PROBE-DRAFT', ready: 'REL-PROBE-READY', exported: 'REL-PROBE-EXPORTED' }
// Identifying values of the fixture lots; none may appear in an answer for a lot that is not exported.
const SECRET_VALUES = ['Fake Commodity Probe Draft', 'Fake Commodity Probe Ready', 'Fake Household Probe', 'P-REL-PROBE-001', 'REL-PROBE-VALID']
const KEYS = {
  valid: 'para/TC/Certificates/rel-probe-valid.pdf',
  expired: 'para/TC/Certificates/rel-probe-expired.pdf',
  otherHtx: 'para/LB/Certificates/rel-probe-other-htx.pdf',
  notCertificate: 'para/TC/Archives/rel-probe-not-a-certificate.pdf',
}
const LOT_IDS = { ready: 'rel_lot_ready' }

/** What an anonymous visitor gets for /q/<code>: status, the visible text and the whole HTML. A new context has no session. */
async function visit(browser: Browser, code: string) {
  const context = await browser.newContext({ baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000' })
  try {
    const page = await context.newPage()
    const res = await page.goto(`/q/${encodeURIComponent(code)}`)
    return { status: res?.status(), text: await page.locator('body').innerText(), html: await page.content() }
  } finally {
    await context.close()
  }
}

async function managerPage(page: Page) {
  await loginAs(page, COOPS.TC.managerPhone, releasePassword(), 'manager')
}

async function exportQr(page: Page, body: object) {
  return page.request.post(`/api/lots/${LOT_IDS.ready}/export-qr`, { data: body })
}

async function expectRefused(page: Page, keys: string[], label: string) {
  const res = await exportQr(page, { certificate_keys: keys })
  expect(res.status(), label).toBe(400)
  expect(((await res.json()) as { error: { code: string } }).error.code, label).toBe('VALIDATION_ERROR')
}

test('anonymous /q/<code> answers a DRAFT and a READY lot exactly like an unknown code, and an exported lot with its data', async ({ browser }) => {
  const nothing = await visit(browser, 'REL-PROBE-NOSUCH')
  expect(nothing.text).toContain(NOT_FOUND_TITLE)
  for (const code of [LOT.draft, LOT.ready]) {
    const seen = await visit(browser, code)
    expect(seen.status, code).toBe(nothing.status)
    expect(seen.text, code).toBe(nothing.text)
    for (const value of SECRET_VALUES) expect(seen.html, `${code} must not leak ${value}`).not.toContain(value)
  }
  const exported = await visit(browser, LOT.exported)
  expect(exported.status).toBe(200)
  // Fails clearly when release-lots.sql was not loaded: the exported lot would then read as not found.
  expect(exported.text, 'the fixture lot is exported: run release-lots.sql first').not.toContain(NOT_FOUND_TITLE)
  expect(exported.html).toContain('Fake Commodity Probe Exported')
})

test('the label page of a lot that is not exported shows "Xuất QR trước khi in tem"; an exported lot gets its label', async ({ page }) => {
  await managerPage(page)
  for (const code of [LOT.draft, LOT.ready]) {
    await page.goto(`/manager/lots/${code}/labels`)
    await expect(page.getByText(PRINT_BLOCKED), code).toBeVisible()
  }
  await page.goto(`/manager/lots/${LOT.exported}/labels`)
  await expect(page.getByRole('heading', { name: `In tem lô ${LOT.exported}` })).toBeVisible()
  await expect(page.getByText(PRINT_BLOCKED)).toHaveCount(0)
})

test('export-qr refuses certificate_keys of another cooperative, of a non-certificate and of an expired certificate; the lot stays hidden', async ({ page }) => {
  await managerPage(page)
  await expectRefused(page, [KEYS.otherHtx], 'certificate of cooperative LB')
  await expectRefused(page, [KEYS.notCertificate], 'a document that is not a certificate')
  await expectRefused(page, [KEYS.expired], 'an expired certificate')
  await expectRefused(page, [KEYS.valid, KEYS.expired], 'a valid key next to an expired one')
  // Still not public: the same answer as for an unknown code, and the label page still asks for the export first.
  const nothing = await visit(page.context().browser()!, 'REL-PROBE-NOSUCH')
  const seen = await visit(page.context().browser()!, LOT.ready)
  expect(seen.status).toBe(nothing.status)
  expect(seen.text).toBe(nothing.text)
  await page.goto(`/manager/lots/${LOT.ready}/labels`)
  await expect(page.getByText(PRINT_BLOCKED)).toBeVisible()
})

test('export-qr with the key of a valid certificate answers 200 and the lot becomes public', async ({ page }) => {
  await managerPage(page)
  const res = await exportQr(page, { certificate_keys: [KEYS.valid] })
  expect(res.status()).toBe(200)
  expect(((await res.json()) as { data: { public_page_url: string } }).data.public_page_url).toBe(`/q/${LOT.ready}`)
  const seen = await visit(page.context().browser()!, LOT.ready)
  expect(seen.status).toBe(200)
  expect(seen.text).not.toContain(NOT_FOUND_TITLE)
  expect(seen.html).toContain('Fake Commodity Probe Ready')
  await page.goto(`/manager/lots/${LOT.ready}/labels`)
  await expect(page.getByText(PRINT_BLOCKED)).toHaveCount(0)
})
