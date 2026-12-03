// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Release Acceptance W3-35 and W3-36, run by project `release` against the booted release stack (the workflow's `release-audit` filter
// is a file name match, so this file runs in the same step). The TC manager signs document download URLs and uploads one document
// through the POST policy the route hands out, on the real S3 store. Needs the cooperatives and the TC manager of release-auth.spec.ts.
// The object stays in place: `down -v` removes the whole stack.
import { test, expect, type Page } from '@playwright/test'
import { COOPS, loginAs, releasePassword } from './release-helpers'

test.describe.configure({ mode: 'serial' })

const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
const UPLOAD = { fileName: 'upload-probe-146.txt', pathPrefix: `para/${COOPS.TC.code}/Areas/`, contentType: 'text/plain' }
const KEY = new RegExp(`^${UPLOAD.pathPrefix}[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-${UPLOAD.fileName}$`)
type Grant = { uploadUrl: string; fields: Record<string, string>; key: string }

let manager: Page
let grant: Grant

const ask = async (body: Record<string, string> = UPLOAD) => manager.request.post('/api/documents/upload', { data: body })

test.beforeAll(async ({ browser }) => {
  manager = await (await browser.newContext({ baseURL: BASE_URL })).newPage()
  await loginAs(manager, COOPS.TC.managerPhone, releasePassword(), 'manager')
})
test.afterAll(async () => { await manager?.context().close() })

// W3-35: signing needs no stored object, so the key is a throwaway.
test('the manager asks for a document download URL: GET /api/documents/url answers a URL that carries X-Amz-Expires=900', async () => {
  const res = await manager.request.get('/api/documents/url?key=para/TC/Projects/ttl-probe.txt')
  expect(res.status()).toBe(200)
  const url = ((await res.json()) as { data: { url: string } }).data.url
  expect(new URL(url).searchParams.get('X-Amz-Expires')).toBe('900')
})

test('the manager asks to upload a new document: POST /api/documents/upload answers a POST policy locked to a unique key and the type', async () => {
  const res = await ask()
  expect(res.status()).toBe(200)
  grant = ((await res.json()) as { data: Grant }).data
  expect(grant.key).toMatch(KEY)
  expect(grant.fields).toMatchObject({ key: grant.key, 'Content-Type': 'text/plain' })
})

test('two grants for the same new name give different keys', async () => {
  const second = ((await (await ask()).json()) as { data: Grant }).data
  expect(second.key).toMatch(KEY)
  expect(second.key).not.toBe(grant.key)
})

test('a grant for text/html is refused: POST /api/documents/upload answers 400 DOCUMENT_TYPE_NOT_ALLOWED', async () => {
  const res = await ask({ ...UPLOAD, fileName: 'probe.html', contentType: 'text/html' })
  expect(res.status()).toBe(400)
  expect(((await res.json()) as { error: { code: string } }).error.code).toBe('DOCUMENT_TYPE_NOT_ALLOWED')
})

test('a file named .folder is refused: POST /api/documents/upload answers 400 DOCUMENT_NAME_RESERVED', async () => {
  const res = await ask({ ...UPLOAD, fileName: '.folder' })
  expect(res.status()).toBe(400)
  expect(((await res.json()) as { error: { code: string } }).error.code).toBe('DOCUMENT_NAME_RESERVED')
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

test('the folder lists the stored document once, by its name without the uuid', async () => {
  const res = await manager.request.get(`/api/documents?path=${encodeURIComponent(UPLOAD.pathPrefix)}`)
  expect(res.status()).toBe(200)
  const docs = ((await res.json()) as { data: { documents: { name: string; key: string }[] } }).data.documents
  const same = docs.filter((d) => d.name === UPLOAD.fileName)
  expect(same).toHaveLength(1)
  expect(same[0].key).toBe(grant.key)
})

test('a third request for the stored name is refused: POST /api/documents/upload answers 409 DOCUMENT_EXISTS', async () => {
  const res = await ask()
  expect(res.status()).toBe(409)
  expect(((await res.json()) as { error: { code: string } }).error.code).toBe('DOCUMENT_EXISTS')
})

// A real browser, from the web origin to the storage host: the upload became a cross-origin multipart POST, and only a browser shows
// that the response, the field order and the success status are accepted by the page.
const UI_FILE = { name: 'ui-probe-146.txt', mimeType: 'text/plain', buffer: Buffer.from('ui probe 146') }

async function uploadThroughThePage() {
  await manager.getByRole('button', { name: 'Tải tài liệu lên' }).click()
  await manager.locator('input[type=file]').setInputFiles(UI_FILE)
  await manager.getByRole('button', { name: 'Tải lên', exact: true }).click()
}

test('the manager uploads a text file on the documents page and sees it listed once', async () => {
  await manager.goto('/manager/documents')
  await expect(manager.getByText('Kho tài liệu P.A.R.A')).toBeVisible()
  await uploadThroughThePage()
  await expect(manager.getByRole('dialog')).toBeHidden({ timeout: 15_000 })
  await expect(manager.getByText(UI_FILE.name, { exact: true })).toHaveCount(1)
})

test('the manager uploads the same file name again and the page says the name is taken', async () => {
  await uploadThroughThePage()
  await expect(manager.getByText('Đã có tệp cùng tên trong thư mục này. Hãy đổi tên tệp rồi tải lên lại.')).toBeVisible()
})
