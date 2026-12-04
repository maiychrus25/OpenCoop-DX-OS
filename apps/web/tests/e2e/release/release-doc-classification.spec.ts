// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Release Acceptance probe for issue #280 (document classification), run by project `release` against the release stack whose web was
// recreated with DXOS_DOC_CLASSIFICATION=1 (see the workflow step before it). Real Keycloak sign-in, the real object store, real Postgres.
// Needs the cooperatives and the TC manager of release-auth.spec.ts and the lot of platform/tests/fixtures/release-doc-classification.sql.
// Files: one certificate (POST /api/certificates, so a row and a stored object exist) attached to an exported lot, and one uploaded file under Areas/.
// Labels cannot be removed through the API, so nothing is "restored": every run uses new file names, and the lot fixture is reloaded per run.
// The audit trail of the label writes is read by the workflow step after this spec (this spec has no database access).
// Routes that sign or list a certificate and are checked both ways here: GET /api/documents/url, GET /api/certificates/[id]/file, GET /api/certificates,
// GET /api/documents, GET /api/lot/[lot_code]/certificate, GET /api/lots/[id] (officer), GET /q/[lot_code] (public page), GET /api/lineage/bundle (officer, public filter).
// NOT shown here: "an unlabelled file is CONFIDENTIAL, not handed to the assistant" (the chatbot needs a model; the officer's 200 below proves only "not SECRET"),
// the Telegram documents tool, journal photos (/api/journal signs them with the same helper; the release stack has no journal fixture) and the database invariants;
// Jest and the Postgres suites cover those. Known limits: an EventSource reconnect during the cookie-free reads cannot affect this spec (it forges no cookie);
// an officer left with a temporary password by a crashed earlier run is settled in beforeAll.
import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type APIRequestContext, type APIResponse, type Page } from '@playwright/test'
import { ADMIN_USERNAME, COOPS, findUsers, loginAs, releasePassword, settleTemporaryPassword } from './release-helpers'

test.describe.configure({ mode: 'serial' })

const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:3000'
const LOT = { id: 'rel_dc_lot', code: 'REL-PROBE-DOCS' }
const OFFICER = { name: 'Can Bo Probe 280', phone: '0900000280' }
const RUN = Date.now()
const CERT_NUMBER = `DC-PROBE-${RUN}`
const CERT_NAME = `dc-probe-${RUN}.pdf`
const AREA_NAME = `dc-probe-${RUN}.txt`
const CERT_FOLDER = `para/${COOPS.TC.code}/Certificates/`
const AREA_FOLDER = `para/${COOPS.TC.code}/Areas/`

let manager: Page
let officer: Page
let anonymous: APIRequestContext
let certId = ''
let certKey = ''
let areaKey = ''

const day = (offsetDays: number) => new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10)
const errorCode = async (res: APIResponse) => ((await res.json()) as { error: { code: string } }).error.code
const noFollow = { maxRedirects: 0 }
const urlOf = (page: Page, key: string) => page.request.get(`/api/documents/url?key=${encodeURIComponent(key)}`)
const publicRoute = (key: string) => anonymous.get(`/api/lot/${LOT.code}/certificate?key=${encodeURIComponent(key)}`, noFollow)

async function listed(page: Page, folder: string, name: string) {
  const res = await page.request.get(`/api/documents?path=${encodeURIComponent(folder)}`)
  expect(res.status()).toBe(200)
  const docs = ((await res.json()) as { data: { documents: { name: string; key: string; classification?: string | null }[] } }).data.documents
  return docs.filter((d) => d.name === name)
}

type TraceView = { certificates?: { number: string }[]; certificates_withheld?: number }

/** What an officer's GET /api/lots/[id] and the public-filtered evidence bundle (GET /api/lineage/bundle) say about the lot's certificates. */
async function officerTrace(): Promise<TraceView> {
  const res = await officer.request.get(`/api/lots/${LOT.id}`)
  expect(res.status()).toBe(200)
  return ((await res.json()) as { data: { trace: TraceView } }).data.trace
}
async function bundleTrace(): Promise<TraceView> {
  const res = await officer.request.get(`/api/lineage/bundle?lot=${LOT.code}`)
  expect(res.status()).toBe(200)
  return ((await res.json()) as { trace: TraceView }).trace
}
const hasCertificate = (trace: TraceView) => (trace.certificates ?? []).some((c) => c.number === CERT_NUMBER)
async function publicPageShowsCertificate() {
  const res = await anonymous.get(`/q/${LOT.code}`)
  expect(res.status()).toBe(200)
  return (await res.text()).includes(CERT_NUMBER)
}

async function label(key: string, classification: string) {
  const res = await manager.request.put('/api/documents/label', { data: { key, classification } })
  expect(res.status(), `label ${classification}`).toBe(200)
  expect(((await res.json()) as { data: { classification: string } }).data.classification).toBe(classification)
}

test.beforeAll(async ({ browser, playwright }, testInfo) => {
  const base = { baseURL: BASE_URL }
  // The certificate and lot routes are tea-core paths; idempotent, as in release-stepup.spec.ts.
  const admin = await (await browser.newContext(base)).newPage()
  await loginAs(admin, ADMIN_USERNAME, releasePassword(), 'platform_admin')
  expect((await admin.request.put(`/api/platform/htx/${COOPS.TC.code}/packs`, { data: { packs: ['tea-core'] } })).status()).toBe(200)
  await admin.context().close()

  manager = await (await browser.newContext(base)).newPage()
  await loginAs(manager, COOPS.TC.managerPhone, releasePassword(), 'manager')
  // The workflow step after this spec pins the audit actor to this id (a Keycloak id is not a secret); it reads the file from the Playwright output directory.
  const [managerUser] = await findUsers(COOPS.TC.managerPhone)
  fs.mkdirSync(testInfo.project.outputDir, { recursive: true })
  fs.writeFileSync(path.join(testInfo.project.outputDir, 'doc-classification-actor.txt'), managerUser.id)
  const [existing] = await findUsers(OFFICER.phone)
  if (!existing) {
    const invite = await manager.request.post('/api/members/invite', { data: { fullName: OFFICER.name, phone: OFFICER.phone, pin: releasePassword(), role: 'officer' } })
    expect(invite.status(), 'invite the officer').toBe(201)
  }
  // Also for an officer a crashed earlier run left with the temporary password (the update-password action is still required).
  if (!existing || existing.requiredActions?.includes('UPDATE_PASSWORD')) await settleTemporaryPassword(OFFICER.phone)
  officer = await (await browser.newContext(base)).newPage()
  await loginAs(officer, OFFICER.phone, releasePassword(), 'officer')
  anonymous = await playwright.request.newContext(base)
})
test.afterAll(async () => {
  await manager?.context().close()
  await officer?.context().close()
  await anonymous?.dispose()
})

test('a certificate file and a file under Areas are stored, and the certificate is attached to the exported lot', async () => {
  const created = await manager.request.post('/api/certificates', {
    multipart: {
      kind: 'OTHER', number: CERT_NUMBER, issuer: 'Fake Issuer', issued_on: day(-30), expires_on: day(365),
      file: { name: CERT_NAME, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 probe 280') },
    },
  })
  expect(created.status()).toBe(201)
  certId = ((await created.json()) as { data: { id: string } }).data.id

  const asked = await manager.request.post('/api/documents/upload', { data: { fileName: AREA_NAME, pathPrefix: AREA_FOLDER, contentType: 'text/plain' } })
  expect(asked.status()).toBe(200)
  const grant = ((await asked.json()) as { data: { uploadUrl: string; fields: Record<string, string>; key: string } }).data
  const stored = await manager.request.post(grant.uploadUrl, {
    multipart: { ...grant.fields, file: { name: AREA_NAME, mimeType: 'text/plain', buffer: Buffer.from('probe 280') } },
  })
  expect(stored.status()).toBe(204)
  areaKey = grant.key

  // The API never returns a certificate's file key: the folder listing does.
  const certFiles = await listed(manager, CERT_FOLDER, CERT_NAME)
  expect(certFiles).toHaveLength(1)
  certKey = certFiles[0].key

  const exported = await manager.request.post(`/api/lots/${LOT.id}/export-qr`, { data: { certificate_ids: [certId] } })
  expect(exported.status(), 'export the lot with the certificate').toBe(200)
})

test('without a label the manager list says null; an unlabelled certificate file is the documented PUBLIC default and an unlabelled other file is not SECRET', async () => {
  expect(await listed(officer, AREA_FOLDER, AREA_NAME), 'the officer sees the unlabelled file').toHaveLength(1)
  expect(await listed(officer, CERT_FOLDER, CERT_NAME), 'the officer sees the unlabelled certificate file').toHaveLength(1)
  expect((await listed(manager, AREA_FOLDER, AREA_NAME))[0].classification).toBeNull()
  expect((await listed(manager, CERT_FOLDER, CERT_NAME))[0].classification).toBeNull()
  expect((await urlOf(officer, areaKey)).status()).toBe(200) // proves "not SECRET" only: CONFIDENTIAL is not shown by any route without a model
  expect((await publicRoute(certKey)).status()).toBe(302) // Certificates/ default, attached to an exported lot
})

test('an officer cannot label and a signed-out caller cannot sign', async () => {
  expect((await officer.request.put('/api/documents/label', { data: { key: certKey, classification: 'SECRET' } })).status()).toBe(403)
  expect((await anonymous.get(`/api/documents/url?key=${encodeURIComponent(certKey)}`)).status()).toBe(401)
})

test('SECRET on the certificate file: the officer and the public are refused on every route that signs it; the manager still reads it', async () => {
  await label(certKey, 'SECRET')
  const withheld = await officerTrace()
  expect(hasCertificate(withheld), 'the officer lot view has no entry of the certificate').toBe(false)
  expect(withheld.certificates_withheld).toBe(1)
  expect(hasCertificate(await bundleTrace()), 'the evidence bundle has no entry of the certificate').toBe(false)
  expect(await publicPageShowsCertificate(), 'the public page does not show the certificate').toBe(false)
  const byUrl = await urlOf(officer, certKey)
  expect(byUrl.status()).toBe(403)
  expect(await errorCode(byUrl)).toBe('FORBIDDEN')
  expect((await officer.request.get(`/api/certificates/${certId}/file`, noFollow)).status()).toBe(403)
  const list = ((await (await officer.request.get('/api/certificates')).json()) as { data: { id: string; file_name: string | null }[] }).data
  expect(list.find((c) => c.id === certId)?.file_name, 'the officer list blanks the name').toBeNull()
  expect(await listed(officer, CERT_FOLDER, CERT_NAME), 'the officer folder list leaves the file out').toHaveLength(0)
  expect((await publicRoute(certKey)).status()).toBe(403)
  expect((await urlOf(manager, certKey)).status()).toBe(200)
  expect((await manager.request.get(`/api/certificates/${certId}/file`, noFollow)).status()).toBe(302)
})

test('SECRET on a file under Areas: the officer is refused and does not see it listed; the manager reads it', async () => {
  await label(areaKey, 'SECRET')
  expect((await urlOf(officer, areaKey)).status()).toBe(403)
  expect(await listed(officer, AREA_FOLDER, AREA_NAME)).toHaveLength(0)
  expect((await urlOf(manager, areaKey)).status()).toBe(200)
  expect((await listed(manager, AREA_FOLDER, AREA_NAME))[0].classification).toBe('SECRET')
})

test('PUBLIC on the certificate file: the officer and the public are served', async () => {
  await label(certKey, 'PUBLIC')
  const listedCerts = ((await (await officer.request.get('/api/certificates')).json()) as { data: { id: string; file_name: string | null }[] }).data
  expect(listedCerts.find((c) => c.id === certId)?.file_name, 'the officer list shows the name').not.toBeNull()
  const shown = await officerTrace()
  expect(hasCertificate(shown), 'the officer lot view has the certificate').toBe(true)
  expect(shown.certificates_withheld ?? 0).toBe(0)
  expect(hasCertificate(await bundleTrace()), 'the evidence bundle has the certificate').toBe(true)
  expect(await publicPageShowsCertificate(), 'the public page shows the certificate').toBe(true)
  expect((await urlOf(officer, certKey)).status()).toBe(200)
  expect((await officer.request.get(`/api/certificates/${certId}/file`, noFollow)).status()).toBe(302)
  expect((await publicRoute(certKey)).status()).toBe(302)
})

test('INTERNAL on the certificate file: the officer is served, the public is refused; the same label again is accepted', async () => {
  await label(certKey, 'INTERNAL')
  expect(hasCertificate(await officerTrace()), 'the officer lot view keeps it').toBe(true)
  expect(hasCertificate(await bundleTrace()), 'the evidence bundle (public filter) drops it').toBe(false)
  expect(await publicPageShowsCertificate(), 'the public page drops it').toBe(false)
  expect((await urlOf(officer, certKey)).status()).toBe(200)
  expect((await officer.request.get(`/api/certificates/${certId}/file`, noFollow)).status()).toBe(302)
  expect((await publicRoute(certKey)).status()).toBe(403)
  await label(certKey, 'INTERNAL') // no new audit event: the workflow step after this spec counts exactly four
})
