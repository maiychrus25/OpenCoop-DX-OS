// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Release Acceptance W3-04 (release gate matrix rows 6 and 12), run by project `release` against the booted release stack.
// Needs the cooperatives and the TC manager of release-auth.spec.ts AND the rows of platform/tests/fixtures/release-lots.sql, which the
// workflow loads between the two spec runs (release-auth first, this spec second). Lots and certificates are fake fixture rows.
// The cooperative TC is created without industry packs, so the first test enables tea-core the way an operator does (PUT /api/platform/htx/TC/packs).
// Nothing is cleaned up: the fixture is re-runnable and the workflow's `down -v` removes the whole stack; nothing here is real data.
// The not-found card is served with status 200, so a status is never taken as proof; the visible text and the HTML are.
import { test, expect, type Browser, type Page } from '@playwright/test'
import { ADMIN_USERNAME, COOPS, loginAs, releasePassword } from './release-helpers'

test.describe.configure({ mode: 'serial' })

const NOT_FOUND_TITLE = 'Không tìm thấy dữ liệu'
const PRINT_BLOCKED = 'Xuất QR trước khi in tem'
const LOT = { draft: 'REL-PROBE-DRAFT', ready: 'REL-PROBE-READY', exported: 'REL-PROBE-EXPORTED' }
// Identifying values of the fixture lots; none may appear in an answer for a lot that is not exported.
const SECRET_VALUES = ['Fake Commodity Probe Draft', 'Fake Commodity Probe Ready', 'Fake Household Probe', 'P-REL-PROBE-001', 'REL-PROBE-VALID',
  'TC-MS-REL-PROBE-01', 'Fake Crop Probe', COOPS.TC.name]
const KEYS = {
  valid: 'para/TC/Certificates/rel-probe-valid.pdf',
  expired: 'para/TC/Certificates/rel-probe-expired.pdf',
  otherHtx: 'para/LB/Certificates/rel-probe-other-htx.pdf',
  notCertificate: 'para/TC/Archives/rel-probe-not-a-certificate.pdf',
  lbRowTcKey: 'para/TC/Certificates/rel-probe-lb-row.pdf',
}
const OUTSIDE_HTX = 'certificate_keys must belong to your HTX'
const NOT_VALID_CERTIFICATE = 'certificate_keys must be files of valid certificates of your HTX'
const LOT_IDS = { ready: 'rel_lot_ready' }

// Observed once in CI: body text was empty right after `goto`, and the page was fully rendered a moment later. app/loading.tsx shows a text-free
// skeleton (no h1) before the content, which likely explains it; why the reveal can come after `load` is not established (not proven in a browser).
// Whatever the mechanism, a visible h1 (every outcome of /q and /htx renders one, the skeleton has none) means the real page is there: read after it.
async function expectRendered(page: Page, title?: string) {
  const heading = page.getByRole('heading', { level: 1 }).first()
  await expect(heading).toBeVisible()
  if (title) await expect(heading).toHaveText(title)
}

/** What an anonymous visitor gets for /q/<code>: status, the visible text and the whole HTML. A new context has no session. */
async function visit(browser: Browser, code: string) {
  const context = await browser.newContext({ baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000' })
  try {
    const page = await context.newPage()
    const res = await page.goto(`/q/${encodeURIComponent(code)}`)
    await expectRendered(page)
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

// The message pins each case to the rule that refused it (a body that fails the schema is also 400 VALIDATION_ERROR).
async function expectRefused(page: Page, keys: string[], message: string, label: string) {
  const res = await exportQr(page, { certificate_keys: keys })
  expect(res.status(), label).toBe(400)
  const error = ((await res.json()) as { error: { code: string; message: string } }).error
  expect(error.code, label).toBe('VALIDATION_ERROR')
  expect(error.message, label).toBe(message)
}

test('the platform admin enables the tea-core pack for TC, as an operator does after creating a cooperative', async ({ page }) => {
  await loginAs(page, ADMIN_USERNAME, releasePassword(), 'platform_admin')
  const res = await page.request.put(`/api/platform/htx/${COOPS.TC.code}/packs`, { data: { packs: ['tea-core'] } })
  expect(res.status()).toBe(200)
  expect(((await res.json()) as { data: { packs: string[] } }).data.packs).toContain('tea-core')
})

test('anonymous /q/<code> shows a DRAFT and a READY lot exactly like an unknown code (text and HTML), and an exported lot with its data', async ({ browser }) => {
  const nothing = await visit(browser, 'REL-PROBE-NOSUCH')
  expect(nothing.text).toContain(NOT_FOUND_TITLE)
  for (const code of [LOT.draft, LOT.ready]) {
    const seen = await visit(browser, code)
    expect(seen.status, code).toBe(nothing.status)
    expect(seen.text, code).toBe(nothing.text)
    for (const value of SECRET_VALUES) expect(seen.html, `${code} must not leak ${value}`).not.toContain(value)
  }
  const exported = await visit(browser, LOT.exported)
  // Fails clearly when release-lots.sql was not loaded: the exported lot would then read as not found.
  expect(exported.text, 'the fixture lot is exported: run release-lots.sql first').not.toContain(NOT_FOUND_TITLE)
  expect(exported.html).toContain('Fake Commodity Probe Exported')
})

test('anonymous /htx/<code> lists the exported lot and neither the DRAFT nor the READY lot (text and HTML)', async ({ browser }) => {
  const context = await browser.newContext({ baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000' })
  try {
    const page = await context.newPage()
    await page.goto(`/htx/${COOPS.TC.code}`)
    await expectRendered(page, COOPS.TC.name)
    const text = await page.locator('body').innerText()
    const html = await page.content()
    // Fails clearly when release-lots.sql was not loaded: the exported lot would then be missing.
    expect(text, 'the fixture lot is exported: run release-lots.sql first').toContain(LOT.exported)
    for (const code of [LOT.draft, LOT.ready]) {
      expect(text, `${code} must not be listed`).not.toContain(code)
      expect(html, `${code} must not be in the HTML`).not.toContain(code)
    }
    for (const value of ['Fake Commodity Probe Draft', 'Fake Commodity Probe Ready']) expect(html, value).not.toContain(value)
    // The exported fixture lot (REL-PROBE-EXPORTED) is on the page and carries a buyer and a destination: whole rows must not reach the HTML.
    for (const value of ['Fake Buyer Probe', 'Fake Destination Probe']) expect(html, `${value} must not be in the HTML`).not.toContain(value)
  } finally {
    await context.close()
  }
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
  await expectRefused(page, [KEYS.otherHtx], OUTSIDE_HTX, 'key under the prefix of cooperative LB')
  await expectRefused(page, [KEYS.lbRowTcKey], NOT_VALID_CERTIFICATE, 'a certificate row of LB with a key under the TC prefix')
  await expectRefused(page, [KEYS.notCertificate], NOT_VALID_CERTIFICATE, 'a document that is not a certificate')
  await expectRefused(page, [KEYS.expired], NOT_VALID_CERTIFICATE, 'an expired certificate')
  await expectRefused(page, [KEYS.valid, KEYS.expired], NOT_VALID_CERTIFICATE, 'a valid key next to an expired one')
  // Still not public after all refusals (one check is enough: a lot only ever moves READY -> QR_EXPORTED): the same answer as for an unknown code, and the label page still asks for the export first.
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
  expect(seen.text).not.toContain(NOT_FOUND_TITLE)
  expect(seen.html).toContain('Fake Commodity Probe Ready')
  // The certificate was attached: its number is on the public page.
  expect(seen.html).toContain('REL-PROBE-VALID')
  await page.goto(`/manager/lots/${LOT.ready}/labels`)
  await expect(page.getByText(PRINT_BLOCKED)).toHaveCount(0)
})

// Last: REL-PROBE-READY was exported above, so its snapshot (public_page_data) now holds the household name and the parcel code, and TC keeps
// public_show_names = false. The cooperative page lists that lot and must still not carry the snapshot.
test('anonymous /htx/<code> after the export lists the newly exported lot and carries no household name, buyer, destination or parcel code', async ({ browser }) => {
  const context = await browser.newContext({ baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000' })
  try {
    const page = await context.newPage()
    await page.goto(`/htx/${COOPS.TC.code}`)
    await expectRendered(page, COOPS.TC.name)
    const html = await page.content()
    expect(html, 'the exported lots are listed').toContain(LOT.ready)
    for (const value of ['Fake Household Probe', 'P-REL-PROBE-001', 'Fake Buyer Probe', 'Fake Destination Probe', 'REL-PROBE-VALID', KEYS.valid]) {
      expect(html, `${value} must not be in the HTML`).not.toContain(value)
    }
  } finally {
    await context.close()
  }
})
