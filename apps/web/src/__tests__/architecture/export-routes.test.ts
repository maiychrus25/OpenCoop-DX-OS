/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import fs from 'fs'
import path from 'path'
import { APPROVER_ROLES } from '@/application/agent/action-catalog'
import { isDocumentStaff } from '@/domain/document/document-lifecycle'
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
  /** For a route with several handlers: the text between these two markers is the handler that hands out the file. */
  scope?: [from: string, to: string]
  knownGap?: string
}

const FILE_ROUTES: Record<string, FileRoute> = {
  'agent/app-requests/[id]/files/[name]': { dataset: 'app_build_file', callers: ['manager'], knownGap: 'manager reads the spec, review and screenshots of an app build; the dataset is not in the table, so it counts as CONFIDENTIAL' },
  'agent/proposals/[id]/evidence-file': { dataset: 'unlabelled_file', callers: ['manager', 'officer', 'accountant'], knownGap: 'manager, officer and accountant get a 60 second link to a clean intake photo cited by a proposal (an accountant only for kinds that role may see); the photo has no label, so it is CONFIDENTIAL' },
  'app-store/apps/[id]/screenshots/[position]': { dataset: 'app_store_screenshot', callers: ['manager'], knownGap: 'manager reads catalogue screenshots; the dataset is not in the table, so it counts as CONFIDENTIAL (it holds no cooperative data)' },
  // Workspace layer (showcase studio), proposed: the owner has not seen this entry yet.
  'assessments/dti-showcase': { dataset: 'dti_showcase_evaluation', callers: ['manager'], knownGap: 'manager downloads a CSV (POST ?format=csv) of the DTI, HPDI and Vitality showcase scores; the dataset is not in the table, so it counts as CONFIDENTIAL (it holds no cooperative data: only scores computed from the inputs the manager sends and the fixed sample archetypes, no name, code or stored record)' },
  'assessments/hpdi-mini/snapshots/[id]/export.csv': { dataset: 'hpdi_mini_snapshot', callers: ['manager'], knownGap: 'manager downloads a self-assessment snapshot CSV; the dataset is not in the table, so it counts as CONFIDENTIAL' },
  'certificates/[id]/file': { dataset: 'htx_certificate_file', callers: ['manager', 'officer'], knownGap: 'manager and officer open a certificate file by a redirect to a signed link; the route checks the document label (a secret file is for the manager only) but the dataset is not in the table, so it counts as CONFIDENTIAL' },
  'diagnosis': { dataset: 'disease_photo', callers: ['farmer'], knownGap: 'POST uploads a field photo and answers with a signed link to it (CONFIDENTIAL); farmer only, own cooperative' },
  'data-subject-requests/[id]/export': { dataset: 'household', callers: ['manager'], throughExportModule: true },
  'documents/[id]/versions/[vid]/url': { dataset: 'managed_document', callers: ['officer', 'manager'], knownGap: 'officer and manager get a 15 minute signed link to a version of a managed document; the route checks state, scan and the level of that document (an officer up to CONFIDENTIAL, a manager up to SECRET) but the dataset is not in the table, so it counts as CONFIDENTIAL' },
  'documents/url': { dataset: 'managed_document', callers: ['officer', 'manager'], knownGap: 'officer and manager get a signed link to any document key of the cooperative; the document label decides who may be signed (secret only for the manager) but the dataset is not in the table, so it counts as CONFIDENTIAL' },
  'input-advances/export.csv': { dataset: 'input_advance', callers: ['manager', 'accountant'], knownGap: 'manager and accountant download every input advance of the cooperative with household names (CONFIDENTIAL), up to 20000 rows' },
  'internal/app-core/[appId]/files/content': { dataset: 'unlabelled_file', callers: ['service'], knownGap: 'an app with the files permission reads the bytes of its own clean files (a file without a label is CONFIDENTIAL)' },
  'internal/app-core/[appId]/files/download-url': { dataset: 'unlabelled_file', callers: ['service'], knownGap: 'an app with the files permission gets a signed link to its own clean files (a file without a label is CONFIDENTIAL)' },
  'internal/telegram/media': { dataset: 'app_build_file', callers: ['service'], knownGap: 'the Telegram relay reads app build screenshots and the bulletin as audio; neither dataset is in the table, so they count as CONFIDENTIAL (the bulletin is already published)' },
  'journal': { dataset: 'journal_photo', callers: ['farmer', 'officer', 'manager', 'accountant', 'platform_admin'], scope: ['async function getJournalEntries', 'async function postJournalEntry'], knownGap: 'GET lists journal entries with a 1 hour signed link to each photo (CONFIDENTIAL). The route admits any signed-in role (auth() only, no role check); the rows are limited by the Hasura gateway read for that role, which is not verified here. A farmer is pinned to the own household by the route; a photo labelled secret is not signed for the other roles; a role with no cooperative code gets no link' },
  'leaf-tickets/export.csv': { dataset: 'leaf_ticket', callers: ['manager', 'accountant'], knownGap: 'manager and accountant download every leaf ticket of the cooperative with household names (CONFIDENTIAL), up to 20000 rows' },
  'lineage/bundle': { dataset: 'lot_evidence_bundle', callers: ['manager', 'officer'], knownGap: 'manager and officer download a signed evidence bundle of a lot meant for outsiders (names hidden as on the public page); the dataset is not in the table, so it counts as CONFIDENTIAL' },
  'lot/[lot_code]/certificate': { dataset: 'public_certificate', callers: ['public'] },
  'lots/[id]/export-qr': { dataset: 'public_lot_trace', callers: ['manager', 'officer'] },
  'officer/diseases': { dataset: 'disease_photo', callers: ['officer'], knownGap: 'officer lists pending disease reports with a signed link to each photo (CONFIDENTIAL)' },
  'parcels/[id]/latest-photo': { dataset: 'disease_photo', callers: ['farmer', 'officer', 'manager', 'accountant'], knownGap: 'any role of the cooperative gets a signed link to the latest disease photo of any parcel of the cooperative (TenantGuard checks the cooperative only, not the household), through GetParcelPhotoUseCase' },
  'platform/disease-dataset': { dataset: 'disease_photo', callers: ['platform_admin'], knownGap: 'platform admin reads a manifest of signed field-photo links from consenting cooperatives, for model training (CONFIDENTIAL)' },
  'reports/season.csv': { dataset: 'season_report', callers: ['manager', 'accountant'], knownGap: 'manager and accountant download a season report section (totals and rows per household where the section has them); the dataset is not in the table, so it counts as CONFIDENTIAL' },
}

// A route that matches the detector and is not a data export, with the reason.
const NOT_A_DATA_EXPORT: Record<string, string> = {
  certificates: 'imports CertificateUseCases, which also holds the CertificateFileUrl signer; this route only lists and creates certificates and signs nothing',
  'certificates/[id]/revoke': 'imports CertificateUseCases, which also holds the CertificateFileUrl signer; this route only revokes and signs nothing',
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

const SRC = path.join(__dirname, '../..')
// A signer: the storage ports' presign methods, the document lifecycle's versionUrl, and the `presignedUrl` an upload answers with.
// signableDocumentKeys and signableTrace are label filters that decide which keys may be signed; they sign nothing themselves.
const SIGNER_CALL = /\.(?:getPresignedUrl|generateDownloadUrl|createDownloadUrl|downloadUrl|versionUrl|presignedGetObject)\(|\.presignedUrl\b/

function resolveImport(from: string, spec: string): string | null {
  const base = spec.startsWith('@/') ? path.join(SRC, spec.slice(2)) : spec.startsWith('.') ? path.resolve(path.dirname(from), spec) : null
  if (!base) return null
  for (const candidate of [`${base}.ts`, path.join(base, 'index.ts')]) if (fs.existsSync(candidate)) return candidate
  return null
}

const signs = (file: string) => SIGNER_CALL.test(stripComments(fs.readFileSync(file, 'utf8')))

/**
 * True when the route, or an application or lib file it imports directly, calls a signer. Infrastructure is not followed (a route that
 * only builds an adapter does not sign) and neither is a second hop (that would reach every agent route through the chat tools): a use
 * case or helper that signs for a route is one the route imports itself.
 */
export function reachesASigner(file: string): boolean {
  if (signs(file)) return true
  const code = stripComments(fs.readFileSync(file, 'utf8'))
  return Array.from(code.matchAll(/(?:from|import\()\s*['"]([^'"]+)['"]/g), (m) => m[1])
    .filter((spec) => spec.startsWith('.') || /^@\/(application|lib)\//.test(spec))
    .map((spec) => resolveImport(file, spec))
    .some((resolved) => resolved !== null && signs(resolved))
}

function gapCallers(entry: FileRoute): Caller[] {
  if (entry.throughExportModule) return []
  const level = datasetLevel(entry.dataset)
  return entry.callers.filter((caller) => (caller === 'public' || caller === 'service' ? level !== 'PUBLIC' : !canRoleExportRecord(caller, level, false)))
}

const TENANT_ROLES: Caller[] = ['farmer', 'officer', 'manager', 'accountant']
const sorted = (callers: readonly string[]) => Array.from(new Set(callers)).sort() as Caller[]

/**
 * Whom a route's guard admits, read from its text: the roles of requireRole, the named guards, or the full chain of `role !== 'x'`
 * tests (every literal is a role let through). Anything it cannot read is 'unreadable', which never equals a list. A guard that is
 * widened or narrowed changes this set and fails the list.
 */
export function admittedCallers(source: string): Caller[] | ['unreadable'] {
  const code = stripComments(source)
  const requireRole = code.match(/requireRole\(\s*\w+\s*,([^)]*)\)/)
  if (requireRole) return sorted(Array.from(requireRole[1].matchAll(/'(\w+)'/g), (m) => m[1]))
  if (/requirePlatformAdmin\(/.test(code)) return ['platform_admin']
  if (/requireManagerSession\(/.test(code)) return ['manager']
  if (/isApproverRole\(/.test(code)) return sorted(APPROVER_ROLES)
  if (/requireAppCaller\(|requireTelegramCaller\(/.test(code)) return ['service']
  if (/!==\s*'\w+'\s*\|\|/.test(code)) return ['unreadable']
  const denied = Array.from(code.matchAll(/\brole\s*!==\s*'(\w+)'/g), (m) => m[1])
  if (denied.length > 0) return sorted(denied)
  // The route only signs in; the service of the document lifecycle then admits staff (asserted below).
  if (/\.versionUrl\(/.test(code)) return sorted(EXPORT_CALLER_ROLES.filter((role) => isDocumentStaff(role)))
  if (/requireTenant\(/.test(code)) return sorted(TENANT_ROLES)
  if (/\bauth\(\)/.test(code)) return sorted(EXPORT_CALLER_ROLES)
  return ['public']
}

const scoped = (source: string, scope?: [string, string]) => {
  if (!scope) return source
  const from = source.indexOf(scope[0])
  const to = source.indexOf(scope[1], from)
  return from >= 0 && to > from ? source.slice(from, to) : ''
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
const found = routeFiles().map((file) => ({ file, dir: dirOf(file), source: fs.readFileSync(file, 'utf8') })).filter((r) => handsOutAFile(r.dir, r.source) || reachesASigner(r.file))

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

  it('the detector finds a route that signs through a use case it imports, and not one that only builds an adapter', () => {
    const route = (dir: string) => path.join(ROOT, dir, 'route.ts')
    expect(reachesASigner(route('parcels/[id]/latest-photo'))).toBe(true)
    expect(reachesASigner(route('diagnosis'))).toBe(true)
    expect(reachesASigner(route('platform/disease-dataset'))).toBe(true)
    expect(reachesASigner(route('documents/url'))).toBe(true)
    expect(reachesASigner(route('data-subject-requests'))).toBe(false)
    expect(reachesASigner(route('farm/households/[id]'))).toBe(false)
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

  it('what the guard admits is what the entry says (a widened or narrowed guard fails here)', () => {
    const wrong = Object.entries(FILE_ROUTES).map(([route, entry]) => ({
      route,
      admits: admittedCallers(scoped(found.find((r) => r.dir === route)!.source, entry.scope)),
      says: sorted(entry.callers),
    })).filter((r) => JSON.stringify(r.admits) !== JSON.stringify(r.says))
    expect(wrong).toEqual([])
  })

  it('admittedCallers reads each kind of guard, and a widened guard is a different set', () => {
    expect(admittedCallers("requireRole(tenant, 'manager', 'accountant')")).toEqual(['accountant', 'manager'])
    expect(admittedCallers("if (tenant.role !== 'manager' && tenant.role !== 'officer') return")).toEqual(['manager', 'officer'])
    expect(admittedCallers("if (tenant.role !== 'manager' && tenant.role !== 'officer' && tenant.role !== 'farmer') return")).toEqual(['farmer', 'manager', 'officer'])
    expect(admittedCallers("if (role !== 'manager' || role !== 'officer') return")).toEqual(['unreadable'])
    expect(admittedCallers('await requireTenant()')).toEqual(['accountant', 'farmer', 'manager', 'officer'])
    expect(admittedCallers('const s = await auth()')).toEqual([...EXPORT_CALLER_ROLES].sort())
    expect(admittedCallers('return NextResponse.json({})')).toEqual(['public'])
  })

  it('the document version link is for staff because the service says so, before it signs', () => {
    const service = fs.readFileSync(path.join(SRC, 'application/document/document-lifecycle.service.ts'), 'utf8')
    expect(/async versionUrl\([^)]*\) \{\s*this\.assertStaff\(actor\)/.test(service)).toBe(true)
    expect(EXPORT_CALLER_ROLES.filter((role) => isDocumentStaff(role))).toEqual(['manager', 'officer'])
  })

  it('an exempt route does not use the signer its imports hold', () => {
    for (const route of ['certificates', 'certificates/[id]/revoke']) {
      expect({ route, uses: /CertificateFileUrl/.test(found.find((r) => r.dir === route)!.source) }).toEqual({ route, uses: false })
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
