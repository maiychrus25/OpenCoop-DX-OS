/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import fs from 'fs'
import path from 'path'
import { EXPORT_CALLER_ROLES, canRoleExportRecord, datasetLevel, type ExportCallerRole } from '@/domain/export/tenant-export-bundle'

// WP22-04: every route under app/api that hands out a file (a download, a CSV, a signed link, a redirect to one) is on this exact list
// with the dataset it carries, the level of that dataset (the table in tenant-export-bundle.ts) and who the guard admits TODAY.
// A route that admits someone the classification rule refuses (`canRoleExportRecord(role, level, false)`) carries a `knownGap`:
// the test prints it as a warning and does not change the route. The Product Owner decides each gap. A new file route, or a guard
// that admits another caller than the list says, fails the test.

type Caller = ExportCallerRole | 'public' | 'service'

interface FileRoute {
  dataset: string
  /** Who the guard admits, read from the route (`public`: no sign-in; `service`: a token of an app, the relay or an agent). */
  callers: readonly Caller[]
  /** The route sends everything through the export module (`planSubjectExport`), which decides by level; no gap is possible. */
  throughExportModule?: true
  knownGap?: string
}

const FILE_ROUTES: Record<string, FileRoute> = {
  'agent/app-requests/[id]/files/[name]': { dataset: 'app_build_file', callers: ['manager'], knownGap: 'manager reads the spec, review and screenshots of an app build; the dataset is not in the table, so it counts as CONFIDENTIAL' },
  'agent/proposals/[id]/evidence-file': { dataset: 'unlabelled_file', callers: ['manager', 'officer', 'accountant'], knownGap: 'manager, officer and accountant get a 60 second link to a clean intake photo cited by a proposal (an accountant only for kinds that role may see); the photo has no label, so it is CONFIDENTIAL' },
  'app-store/apps/[id]/screenshots/[position]': { dataset: 'app_store_screenshot', callers: ['manager'], knownGap: 'manager reads catalogue screenshots; the dataset is not in the table, so it counts as CONFIDENTIAL (it holds no cooperative data)' },
  'assessments/hpdi-mini/snapshots/[id]/export.csv': { dataset: 'hpdi_mini_snapshot', callers: ['manager'], knownGap: 'manager downloads a self-assessment snapshot CSV; the dataset is not in the table, so it counts as CONFIDENTIAL' },
  'certificates/[id]/file': { dataset: 'htx_certificate_file', callers: ['manager', 'officer'], knownGap: 'manager and officer open a certificate file by a redirect to a signed link; the route checks the document label (a secret file is for the manager only) but the dataset is not in the table, so it counts as CONFIDENTIAL' },
  'data-subject-requests/[id]/export': { dataset: 'household', callers: ['manager'], throughExportModule: true },
  'input-advances/export.csv': { dataset: 'input_advance', callers: ['manager', 'accountant'], knownGap: 'manager and accountant download every input advance of the cooperative with household names (CONFIDENTIAL), up to 20000 rows' },
  'internal/app-core/[appId]/files/content': { dataset: 'unlabelled_file', callers: ['service'], knownGap: 'an app with the files permission reads the bytes of its own clean files (a file without a label is CONFIDENTIAL)' },
  'internal/app-core/[appId]/files/download-url': { dataset: 'unlabelled_file', callers: ['service'], knownGap: 'an app with the files permission gets a signed link to its own clean files (a file without a label is CONFIDENTIAL)' },
  'internal/telegram/media': { dataset: 'app_build_file', callers: ['service'], knownGap: 'the Telegram relay reads app build screenshots and the bulletin as audio; neither dataset is in the table, so they count as CONFIDENTIAL (the bulletin is already published)' },
  'journal': { dataset: 'journal_photo', callers: ['farmer', 'officer', 'manager'], knownGap: 'GET lists journal entries with a 1 hour signed link to each photo (CONFIDENTIAL); a farmer sees only the own household, an officer and a manager any household of the cooperative; the Hasura gateway read decides the rows and a photo labelled secret is not signed for the other roles' },
  'leaf-tickets/export.csv': { dataset: 'leaf_ticket', callers: ['manager', 'accountant'], knownGap: 'manager and accountant download every leaf ticket of the cooperative with household names (CONFIDENTIAL), up to 20000 rows' },
  'lineage/bundle': { dataset: 'lot_evidence_bundle', callers: ['manager', 'officer'], knownGap: 'manager and officer download a signed evidence bundle of a lot meant for outsiders (names hidden as on the public page); the dataset is not in the table, so it counts as CONFIDENTIAL' },
  'lot/[lot_code]/certificate': { dataset: 'public_certificate', callers: ['public'] },
  'lots/[id]/export-qr': { dataset: 'public_lot_trace', callers: ['manager', 'officer'] },
  'officer/diseases': { dataset: 'disease_photo', callers: ['officer'], knownGap: 'officer lists pending disease reports with a signed link to each photo (CONFIDENTIAL)' },
  'reports/season.csv': { dataset: 'season_report', callers: ['manager', 'accountant'], knownGap: 'manager and accountant download a season report section (totals and rows per household where the section has them); the dataset is not in the table, so it counts as CONFIDENTIAL' },
}

// A route that matches the detector and is not a data export, with the reason.
const NOT_A_DATA_EXPORT: Record<string, string> = {
  tts: 'speech synthesised from the text the caller sends; no stored data leaves',
}

const stripComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

/** What makes a route hand out a file: a download header, a CSV, a signed link, a body of bytes, or an export/download in its path. */
export function handsOutAFile(routeDir: string, source: string): boolean {
  const code = stripComments(source)
  return (
    /(^|\/)(export|download)[^/]*($|\/)/.test(routeDir) ||
    /Content-Disposition|text\/csv|createDownloadUrl|generateDownloadUrl|getPresignedUrl|presignedGetObject/i.test(code) ||
    /new (?:Next)?Response\(\s*(?:Buffer|new Uint8Array|[A-Za-z]+\.bytes)/.test(code)
  )
}

function gapCallers(entry: FileRoute): Caller[] {
  if (entry.throughExportModule) return []
  const level = datasetLevel(entry.dataset)
  return entry.callers.filter((caller) => (caller === 'public' || caller === 'service' ? level !== 'PUBLIC' : !canRoleExportRecord(caller, level, false)))
}

const ROOT = path.join(__dirname, '../../app/api')
function routeFiles(dir = ROOT): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) return e.name === '__tests__' ? [] : routeFiles(full)
    return e.name === 'route.ts' ? [full] : []
  })
}
const dirOf = (file: string) => path.relative(ROOT, path.dirname(file)).split(path.sep).join('/')
const found = routeFiles().map((file) => ({ dir: dirOf(file), source: fs.readFileSync(file, 'utf8') })).filter((r) => handsOutAFile(r.dir, r.source))

describe('every route that hands out a file', () => {
  it('is on the exact list, or is exempt with a reason', () => {
    expect(found.map((r) => r.dir).sort()).toEqual([...Object.keys(FILE_ROUTES), ...Object.keys(NOT_A_DATA_EXPORT)].sort())
  })

  it('the detector sees the routes the survey named, and the new export', () => {
    const dirs = found.map((r) => r.dir)
    for (const named of [
      'reports/season.csv', 'input-advances/export.csv', 'leaf-tickets/export.csv', 'assessments/hpdi-mini/snapshots/[id]/export.csv',
      'lineage/bundle', 'lots/[id]/export-qr', 'internal/app-core/[appId]/files/download-url', 'data-subject-requests/[id]/export',
    ]) expect(dirs).toContain(named)
  })

  it('the detector does not call a plain JSON route a file route', () => {
    expect(handsOutAFile('farm/households', "return NextResponse.json({ data })")).toBe(false)
    expect(handsOutAFile('x', "return new NextResponse(null, { status: 204 })")).toBe(false)
    expect(handsOutAFile('x', "// Content-Disposition in a comment only\nreturn NextResponse.json({})")).toBe(false)
  })

  it('the detector sees each way of handing out a file', () => {
    expect(handsOutAFile('x', "headers: { 'Content-Disposition': 'attachment' }")).toBe(true)
    expect(handsOutAFile('x', "'Content-Type': 'text/csv'")).toBe(true)
    expect(handsOutAFile('x', 'const u = await store.getPresignedUrl(key)')).toBe(true)
    expect(handsOutAFile('x', 'return new NextResponse(Buffer.from(b))')).toBe(true)
    expect(handsOutAFile('reports/export', 'return 1')).toBe(true)
  })

  it('every entry says whom the guard admits, and every caller it names is real', () => {
    for (const [route, entry] of Object.entries(FILE_ROUTES)) {
      expect(entry.callers.length).toBeGreaterThan(0)
      for (const caller of entry.callers) expect([...EXPORT_CALLER_ROLES, 'public', 'service']).toContain(caller)
      expect({ route, dataset: entry.dataset }).toEqual({ route, dataset: expect.stringMatching(/^[a-z_]{3,64}$/) })
    }
  })

  it('an entry has a knownGap exactly when it admits a caller the classification rule refuses', () => {
    const wrong = Object.entries(FILE_ROUTES)
      .filter(([, entry]) => (gapCallers(entry).length > 0) !== (entry.knownGap !== undefined))
      .map(([route]) => route)
    expect(wrong).toEqual([])
  })

  it('a guard named on the list is still in the route (a changed guard fails here)', () => {
    const roleGuards: Record<string, RegExp[]> = {
      'agent/app-requests/[id]/files/[name]': [/requireManagerSession\(/],
      'agent/proposals/[id]/evidence-file': [/isApproverRole\(/],
      'app-store/apps/[id]/screenshots/[position]': [/role !== 'manager'/],
      'assessments/hpdi-mini/snapshots/[id]/export.csv': [/requireRole\(tenant, 'manager'\)/],
      'certificates/[id]/file': [/requireRole\(tenant, 'officer', 'manager'\)/],
      'data-subject-requests/[id]/export': [/requireRole\(tenant, 'manager'\)/],
      'input-advances/export.csv': [/requireRole\(tenant, 'manager', 'accountant'\)/],
      'internal/app-core/[appId]/files/content': [/requireAppCaller\(/],
      'internal/app-core/[appId]/files/download-url': [/requireAppCaller\(/],
      'internal/telegram/media': [/requireTelegramCaller\(/],
      'journal': [/role === 'farmer'/],
      'officer/diseases': [/session\.user\.role !== 'officer'/],
      'leaf-tickets/export.csv': [/requireRole\(tenant, 'manager', 'accountant'\)/],
      'lineage/bundle': [/tenant\.role !== 'manager' && tenant\.role !== 'officer'/],
      'lot/[lot_code]/certificate': [/^(?![\s\S]*requireTenant)/],
      'lots/[id]/export-qr': [/role !== 'officer' && role !== 'manager'/],
      'reports/season.csv': [/requireRole\(tenant, 'manager', 'accountant'\)/],
    }
    expect(Object.keys(roleGuards).sort()).toEqual(Object.keys(FILE_ROUTES).sort())
    for (const [route, patterns] of Object.entries(roleGuards)) {
      const source = stripComments(found.find((r) => r.dir === route)!.source)
      for (const pattern of patterns) expect({ route, ok: pattern.test(source) }).toEqual({ route, ok: true })
    }
  })

  it('prints each known gap as a warning for the Product Owner', () => {
    const lines = Object.entries(FILE_ROUTES)
      .filter(([, entry]) => entry.knownGap)
      .map(([route, entry]) => `WARNING export gap: ${route} [${entry.dataset}, ${datasetLevel(entry.dataset)}]: ${entry.knownGap}`)
    // eslint-disable-next-line no-console
    console.warn(lines.join('\n'))
    expect(lines.length).toBeGreaterThan(0)
  })
})
