// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Release Acceptance W3-07b (release gate matrix row 8, product path), run by project `release` against the booted release stack.
// The TC manager creates a household, changes its phone and address, and sets its bank account through the same API routes the web forms
// call. What the audit trail holds for those writes is read by platform/tests/release-audit-redaction.sh, which the workflow runs right
// after this spec (the personal values are fixed test constants shared with that script; none of them is real).
// Needs the cooperatives and the TC manager of release-auth.spec.ts. The household and its audit events stay in place: audit.events is
// append-only by design, a household with audit rows cannot be erased from it, and `down -v` removes the whole stack.
import { test, expect, type Page } from '@playwright/test'
import { ADMIN_USERNAME, COOPS, loginAs, releasePassword } from './release-helpers'

test.describe.configure({ mode: 'serial' })

// Keep in step with platform/tests/release-audit-redaction.sh.
const NAME = 'Probe Household 146'
const FIRST = { phone: '0900000145', address: '145 Probe Street, Release Gate' }
const CHANGED = { phone: '0900000146', address: '146 Probe Street, Release Gate' }
const BANK = { bank_bin: '970436', bank_account: '1460000000146', bank_account_name: 'PROBE ACCOUNT 146' }

const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
let manager: Page
let householdId = ''

test.beforeAll(async ({ browser }) => {
  // /api/households/[id]/bank is a tea-pack path (TEA_API); the cooperative has no pack until an operator enables it. Idempotent.
  const admin = await (await browser.newContext({ baseURL: BASE_URL })).newPage()
  await loginAs(admin, ADMIN_USERNAME, releasePassword(), 'platform_admin')
  const packs = await admin.request.put(`/api/platform/htx/${COOPS.TC.code}/packs`, { data: { packs: ['tea-core'] } })
  expect(packs.status()).toBe(200)
  await admin.context().close()

  manager = await (await browser.newContext({ baseURL: BASE_URL })).newPage()
  await loginAs(manager, COOPS.TC.managerPhone, releasePassword(), 'manager')
})
test.afterAll(async () => { await manager?.context().close() })

test('the manager creates a household: POST /api/farm/households answers 201 (an INSERT on core.households)', async () => {
  const res = await manager.request.post('/api/farm/households', {
    data: { household_code: 'PROBE-146', owner_name: NAME, phone: FIRST.phone, address: FIRST.address },
  })
  expect(res.status()).toBe(201)
  const body = ((await res.json()) as { data: { id: string; name: string; phone: string; address: string } }).data
  expect(body).toMatchObject({ name: NAME, phone: FIRST.phone, address: FIRST.address })
  householdId = body.id
  expect(householdId).toBeTruthy()
})

test('the manager changes the phone and address: PUT /api/farm/households/[id] answers 200 with the new values (an UPDATE)', async () => {
  const res = await manager.request.put(`/api/farm/households/${householdId}`, { data: CHANGED })
  expect(res.status()).toBe(200)
  expect(((await res.json()) as { data: { phone: string; address: string } }).data).toMatchObject(CHANGED)
})

test('the manager sets the bank account: PUT /api/households/[id]/bank answers 200 with the account masked, and the stored number reads back (an UPDATE)', async () => {
  const res = await manager.request.put(`/api/households/${householdId}/bank`, { data: BANK })
  expect(res.status()).toBe(200)
  // maskAccount keeps the last four digits of the 13-digit number.
  expect(((await res.json()) as { data: unknown }).data).toEqual({
    bank_bin: BANK.bank_bin, bank_name: 'Vietcombank', account_masked: '*********0146', bank_account_name: BANK.bank_account_name,
  })
  // Control: the product really stored the raw number (so "redacted in the audit trail" is not vacuous).
  const stored = await manager.request.get(`/api/households/${householdId}/bank`)
  expect(stored.status()).toBe(200)
  expect(((await stored.json()) as { data: { bank_account: string } }).data.bank_account).toBe(BANK.bank_account)
})

// W3-35: a document download URL lives 900 seconds. Signing needs no stored object, so the key is a throwaway.
test('the manager asks for a document download URL: GET /api/documents/url answers a URL that carries X-Amz-Expires=900', async () => {
  const res = await manager.request.get('/api/documents/url?key=para/TC/Projects/ttl-probe.txt')
  expect(res.status()).toBe(200)
  const url = ((await res.json()) as { data: { url: string } }).data.url
  expect(new URL(url).searchParams.get('X-Amz-Expires')).toBe('900')
})

// W3-36: a document upload is a POST policy on the real S3 store, and a name already in the folder is refused.
const UPLOAD = { fileName: 'upload-probe-146.txt', pathPrefix: `para/${COOPS.TC.code}/Areas/`, contentType: 'text/plain' }
type Grant = { uploadUrl: string; fields: Record<string, string>; key: string }
let grant: Grant

test('the manager asks to upload a new document: POST /api/documents/upload answers a POST policy locked to the key and the type', async () => {
  const res = await manager.request.post('/api/documents/upload', { data: UPLOAD })
  expect(res.status()).toBe(200)
  grant = ((await res.json()) as { data: Grant }).data
  expect(grant.key).toBe(`${UPLOAD.pathPrefix}${UPLOAD.fileName}`)
  expect(grant.fields).toMatchObject({ key: grant.key, 'Content-Type': 'text/plain' })
})

test('the storage refuses the form when the content type is not the one the policy names', async () => {
  const res = await manager.request.post(grant.uploadUrl, {
    multipart: { ...grant.fields, 'Content-Type': 'text/html', file: { name: UPLOAD.fileName, mimeType: 'text/html', buffer: Buffer.from('x') } },
  })
  expect(res.status()).toBe(403)
})

test('the storage takes the form with the policy fields: the document is stored (204)', async () => {
  const res = await manager.request.post(grant.uploadUrl, {
    multipart: { ...grant.fields, file: { name: UPLOAD.fileName, mimeType: 'text/plain', buffer: Buffer.from('probe 146') } },
  })
  expect(res.status()).toBe(204)
})

test('a second upload of the same name in the same folder is refused: POST /api/documents/upload answers 409 DOCUMENT_EXISTS', async () => {
  const res = await manager.request.post('/api/documents/upload', { data: UPLOAD })
  expect(res.status()).toBe(409)
  expect(((await res.json()) as { code: string }).code).toBe('DOCUMENT_EXISTS')
})
