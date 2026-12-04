// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { DomainError, ValidationError } from '@/domain/errors'
import { type DataProvenance, isDataProvenance } from '@/domain/shared/data-provenance'

export const EXPORT_CALLER_ROLES = [
  'platform_admin',
  'manager',
  'officer',
  'accountant',
  'farmer',
] as const

export type ExportCallerRole = (typeof EXPORT_CALLER_ROLES)[number]

export const DOCUMENT_SENSITIVITIES = [
  'PUBLIC',
  'INTERNAL',
  'CONFIDENTIAL',
  'RESTRICTED',
] as const

export type NormalizedDocumentSensitivity = (typeof DOCUMENT_SENSITIVITIES)[number]
export type DocumentSensitivity = NormalizedDocumentSensitivity | null | undefined | ''

export const EXPORT_FORMATS = ['json', 'csv'] as const
export type ExportFormat = (typeof EXPORT_FORMATS)[number]

export type Sha256HexFn = (content: string) => string

export class CrossTenantExportError extends DomainError {
  readonly code = 'CROSS_TENANT_EXPORT_REJECTED'

  constructor(message: string) {
    super(message)
    this.name = 'CrossTenantExportError'
  }
}

export class ExportAuthorizationError extends DomainError {
  readonly code = 'EXPORT_AUTHORIZATION_DENIED'

  constructor(message: string) {
    super(message)
    this.name = 'ExportAuthorizationError'
  }
}

export class ExportChecksumMismatchError extends DomainError {
  readonly code = 'EXPORT_CHECKSUM_MISMATCH'

  constructor(message: string) {
    super(message)
    this.name = 'ExportChecksumMismatchError'
  }
}

export type ExportFieldValue = string | number | boolean | null

export interface TenantExportRecord {
  id: string
  htxProfileId: string
  dataset: string
  sensitivity?: DocumentSensitivity
  bankAccount?: string | null
  nationalId?: string | null
  phone?: string | null
  fields?: Record<string, ExportFieldValue>
}

export interface BuildTenantExportRequest {
  exportId: string
  htxProfileId: string
  exportedAt: string
  exportedByRole: ExportCallerRole
  dataStatus: DataProvenance
  records: readonly TenantExportRecord[]
  includeRestrictedWithApproval?: boolean
  sha256Hex?: Sha256HexFn
}

export interface TenantExportManifestFile {
  path: string
  format: ExportFormat
  dataset: string
  rowCount: number
  sha256: string
}

export interface TenantExportManifest {
  exportId: string
  htxProfileId: string
  exportedAt: string
  exportedByRole: ExportCallerRole
  dataStatus: DataProvenance
  formats: ExportFormat[]
  files: TenantExportManifestFile[]
  excludedCount: number
}

export interface TenantExportBundle {
  manifest: TenantExportManifest
  artifacts: Record<string, string>
}

export interface VerifiedTenantExportSummary {
  verified: true
  htxProfileId: string
  fileCount: number
  totalRows: number
}

const RESTRICTED_APPROVAL_ROLES: ReadonlySet<ExportCallerRole> = new Set<ExportCallerRole>([
  'platform_admin',
  'manager',
])

const INTERNAL_DENIED_ROLES: ReadonlySet<ExportCallerRole> = new Set<ExportCallerRole>([
  'accountant',
  'farmer',
])

const PII_FIELD_KEYS: ReadonlySet<string> = new Set([
  'bankAccount',
  'bank_account',
  'nationalId',
  'national_id',
  'cccd',
  'phone',
  'phoneNumber',
  'phone_number',
])

const DATASET_NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]

const SHA256_INIT = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]

function encodeUtf8Bytes(input: string): number[] {
  if (typeof TextEncoder !== 'undefined') {
    return Array.from(new TextEncoder().encode(input))
  }
  const bytes: number[] = []
  for (let i = 0; i < input.length; i += 1) {
    let code = input.charCodeAt(i)
    if (code < 0x80) {
      bytes.push(code)
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f))
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < input.length) {
      const low = input.charCodeAt(i + 1)
      if (low >= 0xdc00 && low <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00)
        i += 1
        bytes.push(
          0xf0 | (code >> 18),
          0x80 | ((code >> 12) & 0x3f),
          0x80 | ((code >> 6) & 0x3f),
          0x80 | (code & 0x3f),
        )
      } else {
        bytes.push(0xef, 0xbf, 0xbd)
      }
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
    }
  }
  return bytes
}

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits))
}

/** Pure JS FIPS 180-4 SHA-256 fallback requiring no Node builtins. */
export function sha256HexPure(content: string): string {
  const bytes = encodeUtf8Bytes(content)
  const bitLen = bytes.length * 8

  bytes.push(0x80)
  while ((bytes.length % 64) !== 56) {
    bytes.push(0)
  }

  const highBits = Math.floor(bitLen / 0x100000000)
  const lowBits = bitLen >>> 0
  bytes.push(
    (highBits >>> 24) & 0xff,
    (highBits >>> 16) & 0xff,
    (highBits >>> 8) & 0xff,
    highBits & 0xff,
    (lowBits >>> 24) & 0xff,
    (lowBits >>> 16) & 0xff,
    (lowBits >>> 8) & 0xff,
    lowBits & 0xff,
  )

  const hash = SHA256_INIT.slice()
  const w = new Array<number>(64).fill(0)

  for (let offset = 0; offset < bytes.length; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      const j = offset + i * 4
      w[i] = ((bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]) >>> 0
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }

    let a = hash[0]
    let b = hash[1]
    let c = hash[2]
    let d = hash[3]
    let e = hash[4]
    let f = hash[5]
    let g = hash[6]
    let h = hash[7]

    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      const ch = (e & f) ^ (~e & g)
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const temp2 = (S0 + maj) >>> 0

      h = g
      g = f
      f = e
      e = (d + temp1) >>> 0
      d = c
      c = b
      b = a
      a = (temp1 + temp2) >>> 0
    }

    hash[0] = (hash[0] + a) >>> 0
    hash[1] = (hash[1] + b) >>> 0
    hash[2] = (hash[2] + c) >>> 0
    hash[3] = (hash[3] + d) >>> 0
    hash[4] = (hash[4] + e) >>> 0
    hash[5] = (hash[5] + f) >>> 0
    hash[6] = (hash[6] + g) >>> 0
    hash[7] = (hash[7] + h) >>> 0
  }

  return hash.map((word) => word.toString(16).padStart(8, '0')).join('')
}

function isValidCallerRole(role: unknown): role is ExportCallerRole {
  return typeof role === 'string' && (EXPORT_CALLER_ROLES as readonly string[]).includes(role)
}

/** PO Item 12: unclassified (`null`, `undefined`, `''`) defaults to `'CONFIDENTIAL'`. */
export function normalizeDocumentSensitivity(
  sensitivity?: DocumentSensitivity | string,
): NormalizedDocumentSensitivity {
  if (sensitivity === null || sensitivity === undefined) {
    return 'CONFIDENTIAL'
  }
  const normalized = String(sensitivity).trim().toUpperCase()
  if (normalized === '') {
    return 'CONFIDENTIAL'
  }
  if (normalized === 'SECRET') {
    return 'RESTRICTED'
  }
  if ((DOCUMENT_SENSITIVITIES as readonly string[]).includes(normalized)) {
    return normalized as NormalizedDocumentSensitivity
  }
  return 'CONFIDENTIAL'
}

/**
 * The level of each dataset an export may meet, copied from docs/masterplan/wave4/WP22-03-data-lifecycle-policy.md section 2.
 * This module calls the top level RESTRICTED; the policy and the document rule call it SECRET (`normalizeDocumentSensitivity` maps SECRET to RESTRICTED).
 * A dataset that is not listed is CONFIDENTIAL (`datasetLevel`).
 */
export const EXPORT_DATASET_LEVELS: Readonly<Record<string, NormalizedDocumentSensitivity>> = {
  public_lot_trace: 'PUBLIC',
  public_certificate: 'PUBLIC',
  internal_document: 'INTERNAL',
  daily_leaf_price: 'INTERNAL',
  input_item: 'INTERNAL',
  para_seed_sample: 'INTERNAL',
  household: 'CONFIDENTIAL',
  leaf_ticket: 'CONFIDENTIAL',
  input_advance: 'CONFIDENTIAL',
  ledger_entry: 'CONFIDENTIAL',
  settlement_period: 'CONFIDENTIAL',
  member_settlement: 'CONFIDENTIAL',
  journal_photo: 'CONFIDENTIAL',
  disease_photo: 'CONFIDENTIAL',
  chat_conversation: 'CONFIDENTIAL',
  unlabelled_file: 'CONFIDENTIAL',
  bank_account_full: 'RESTRICTED',
  integration_secret: 'RESTRICTED',
}

export function datasetLevel(dataset: string): NormalizedDocumentSensitivity {
  return Object.prototype.hasOwnProperty.call(EXPORT_DATASET_LEVELS, dataset) ? EXPORT_DATASET_LEVELS[dataset] : 'CONFIDENTIAL'
}

export function canRoleExportRecord(
  role: ExportCallerRole,
  sensitivity: DocumentSensitivity,
  includeRestrictedWithApproval = false,
): boolean {
  if (!isValidCallerRole(role)) {
    return false
  }
  const level = normalizeDocumentSensitivity(sensitivity)
  if (level === 'PUBLIC') {
    return true
  }
  if (level === 'INTERNAL') {
    return !INTERNAL_DENIED_ROLES.has(role)
  }
  return RESTRICTED_APPROVAL_ROLES.has(role) && includeRestrictedWithApproval === true
}

function maskPiiString(value: string): string {
  const trimmed = value.trim()
  if (trimmed === '') {
    return ''
  }
  if (trimmed.length <= 4) {
    return '*'.repeat(trimmed.length)
  }
  const visibleSuffix = trimmed.slice(-4)
  return `${'*'.repeat(trimmed.length - 4)}${visibleSuffix}`
}

export function maskExportFieldsForRole<T extends TenantExportRecord>(
  record: T,
  role: ExportCallerRole,
  includeRestrictedWithApproval = false,
): T {
  const hasUnmaskedPiiAccess =
    RESTRICTED_APPROVAL_ROLES.has(role) && includeRestrictedWithApproval === true

  const sortedFields: Record<string, ExportFieldValue> = {}
  const inputFields = record.fields ?? {}
  for (const key of Object.keys(inputFields).sort()) {
    const rawVal = inputFields[key]
    if (!hasUnmaskedPiiAccess && PII_FIELD_KEYS.has(key) && typeof rawVal === 'string') {
      sortedFields[key] = maskPiiString(rawVal)
    } else {
      sortedFields[key] = rawVal
    }
  }

  return {
    ...record,
    sensitivity: normalizeDocumentSensitivity(record.sensitivity),
    bankAccount:
      record.bankAccount != null && !hasUnmaskedPiiAccess
        ? maskPiiString(record.bankAccount)
        : (record.bankAccount ?? null),
    nationalId:
      record.nationalId != null && !hasUnmaskedPiiAccess
        ? maskPiiString(record.nationalId)
        : (record.nationalId ?? null),
    phone:
      record.phone != null && !hasUnmaskedPiiAccess
        ? maskPiiString(record.phone)
        : (record.phone ?? null),
    fields: sortedFields,
  }
}

function escapeCsvCell(value: ExportFieldValue): string {
  if (value === null || value === undefined) {
    return ''
  }
  const text = String(value)
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`
  }
  return text
}

function serializeDatasetCsv(rows: readonly TenantExportRecord[]): string {
  const fieldKeySet = new Set<string>()
  for (const row of rows) {
    for (const key of Object.keys(row.fields ?? {})) {
      fieldKeySet.add(key)
    }
  }
  const fieldKeys = Array.from(fieldKeySet).sort()
  const headers = [
    'id',
    'htxProfileId',
    'dataset',
    'sensitivity',
    'bankAccount',
    'nationalId',
    'phone',
    ...fieldKeys.map((key) => `fields.${key}`),
  ]

  const lines: string[] = [headers.map((h) => escapeCsvCell(h)).join(',')]
  for (const row of rows) {
    const cells: ExportFieldValue[] = [
      row.id,
      row.htxProfileId,
      row.dataset,
      normalizeDocumentSensitivity(row.sensitivity),
      row.bankAccount ?? null,
      row.nationalId ?? null,
      row.phone ?? null,
      ...fieldKeys.map((key) => (row.fields && key in row.fields ? row.fields[key] : null)),
    ]
    lines.push(cells.map((cell) => escapeCsvCell(cell)).join(','))
  }
  return `${lines.join('\n')}\n`
}

function parseCsvRows(content: string): Array<Record<string, string>> {
  const rows: string[][] = []
  let currentRow: string[] = []
  let currentCell = ''
  let inQuotes = false

  for (let i = 0; i < content.length; i += 1) {
    const ch = content[i]
    if (inQuotes) {
      if (ch === '"') {
        if (content[i + 1] === '"') {
          currentCell += '"'
          i += 1
        } else {
          inQuotes = false
        }
      } else {
        currentCell += ch
      }
      continue
    }

    if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      currentRow.push(currentCell)
      currentCell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && content[i + 1] === '\n') {
        i += 1
      }
      currentRow.push(currentCell)
      rows.push(currentRow)
      currentRow = []
      currentCell = ''
    } else {
      currentCell += ch
    }
  }

  if (inQuotes) {
    throw new ExportChecksumMismatchError('Malformed CSV artifact: unterminated quoted cell.')
  }
  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell)
    rows.push(currentRow)
  }

  if (rows.length === 0) {
    throw new ExportChecksumMismatchError('Malformed CSV artifact: missing header row.')
  }

  const headers = rows[0]
  if (!headers.includes('htxProfileId')) {
    throw new ExportChecksumMismatchError('Malformed CSV artifact: missing htxProfileId column.')
  }

  const records: Array<Record<string, string>> = []
  for (let r = 1; r < rows.length; r += 1) {
    const values = rows[r]
    if (values.length !== headers.length) {
      throw new ExportChecksumMismatchError(
        `Malformed CSV artifact: row ${r} column count mismatch.`,
      )
    }
    const obj: Record<string, string> = {}
    for (let c = 0; c < headers.length; c += 1) {
      obj[headers[c]] = values[c]
    }
    records.push(obj)
  }
  return records
}

export function buildTenantExportBundle(request: BuildTenantExportRequest): TenantExportBundle {
  if (!request.exportId || request.exportId.trim() === '') {
    throw new ValidationError('exportId is required', 'INVALID_EXPORT_REQUEST')
  }
  if (!request.htxProfileId || request.htxProfileId.trim() === '') {
    throw new ValidationError('htxProfileId is required', 'INVALID_EXPORT_REQUEST')
  }
  if (!isValidCallerRole(request.exportedByRole)) {
    throw new ExportAuthorizationError(`Unsupported export caller role: ${String(request.exportedByRole)}`)
  }
  if (!isDataProvenance(request.dataStatus)) {
    throw new ValidationError('Invalid dataStatus provenance', 'INVALID_EXPORT_REQUEST')
  }

  const includeRestricted = request.includeRestrictedWithApproval === true
  if (includeRestricted && !RESTRICTED_APPROVAL_ROLES.has(request.exportedByRole)) {
    throw new ExportAuthorizationError(
      `Role '${request.exportedByRole}' cannot request restricted export approval.`,
    )
  }

  // Strict tenant isolation check across ALL input records before any role filtering.
  for (const record of request.records) {
    if (!record.htxProfileId || record.htxProfileId !== request.htxProfileId) {
      throw new CrossTenantExportError(
        `Cross-tenant record detected (${record.id}): expected '${request.htxProfileId}', got '${record.htxProfileId}'.`,
      )
    }
    if (!DATASET_NAME_RE.test(record.dataset)) {
      throw new ValidationError(`Invalid dataset name '${record.dataset}'`, 'INVALID_DATASET_NAME')
    }
  }

  const hasher = request.sha256Hex ?? sha256HexPure
  const grouped = new Map<string, TenantExportRecord[]>()
  let excludedCount = 0

  for (const record of request.records) {
    if (!canRoleExportRecord(request.exportedByRole, record.sensitivity, includeRestricted)) {
      excludedCount += 1
      continue
    }
    const masked = maskExportFieldsForRole(record, request.exportedByRole, includeRestricted)
    const bucket = grouped.get(masked.dataset)
    if (bucket) {
      bucket.push(masked)
    } else {
      grouped.set(masked.dataset, [masked])
    }
  }

  const files: TenantExportManifestFile[] = []
  const artifacts: Record<string, string> = {}

  for (const dataset of Array.from(grouped.keys()).sort()) {
    const rows = (grouped.get(dataset) ?? []).slice().sort((a, b) => a.id.localeCompare(b.id))

    const jsonRows = rows.map((row) => ({
      id: row.id,
      htxProfileId: row.htxProfileId,
      dataset: row.dataset,
      sensitivity: normalizeDocumentSensitivity(row.sensitivity),
      bankAccount: row.bankAccount ?? null,
      nationalId: row.nationalId ?? null,
      phone: row.phone ?? null,
      fields: row.fields ?? {},
    }))
    const jsonContent = `${JSON.stringify(jsonRows, null, 2)}\n`
    const jsonPath = `datasets/${dataset}.json`
    artifacts[jsonPath] = jsonContent
    files.push({
      path: jsonPath,
      format: 'json',
      dataset,
      rowCount: rows.length,
      sha256: hasher(jsonContent),
    })

    const csvContent = serializeDatasetCsv(rows)
    const csvPath = `datasets/${dataset}.csv`
    artifacts[csvPath] = csvContent
    files.push({
      path: csvPath,
      format: 'csv',
      dataset,
      rowCount: rows.length,
      sha256: hasher(csvContent),
    })
  }

  return {
    manifest: {
      exportId: request.exportId,
      htxProfileId: request.htxProfileId,
      exportedAt: request.exportedAt,
      exportedByRole: request.exportedByRole,
      dataStatus: request.dataStatus,
      formats: ['json', 'csv'],
      files,
      excludedCount,
    },
    artifacts,
  }
}

export function verifyTenantExportBundle(
  bundle: TenantExportBundle,
  expectedHtxProfileId: string,
  sha256Hex: Sha256HexFn = sha256HexPure,
): VerifiedTenantExportSummary {
  const { manifest, artifacts } = bundle
  if (
    !manifest ||
    typeof manifest.exportId !== 'string' ||
    typeof manifest.htxProfileId !== 'string' ||
    typeof manifest.exportedAt !== 'string' ||
    !isValidCallerRole(manifest.exportedByRole) ||
    !isDataProvenance(manifest.dataStatus) ||
    !Array.isArray(manifest.formats) ||
    !Array.isArray(manifest.files)
  ) {
    throw new ExportChecksumMismatchError('Invalid export manifest schema.')
  }

  if (manifest.formats.some((fmt) => fmt !== 'json' && fmt !== 'csv')) {
    throw new ExportChecksumMismatchError('Export manifest contains unsupported format.')
  }

  if (manifest.htxProfileId !== expectedHtxProfileId) {
    throw new CrossTenantExportError(
      `Manifest tenant mismatch: expected '${expectedHtxProfileId}', got '${manifest.htxProfileId}'.`,
    )
  }

  const manifestPaths = new Set(manifest.files.map((file) => file.path))
  for (const artifactPath of Object.keys(artifacts)) {
    if (!manifestPaths.has(artifactPath)) {
      throw new ExportChecksumMismatchError(
        `Unlisted artifact present in export bundle: '${artifactPath}'.`,
      )
    }
  }

  let totalRows = 0
  for (const file of manifest.files) {
    if (!/^datasets\/[a-zA-Z0-9_-]{1,64}\.(json|csv)$/.test(file.path)) {
      throw new ExportChecksumMismatchError(`Invalid artifact path in manifest: '${file.path}'.`)
    }
    const content = artifacts[file.path]
    if (typeof content !== 'string') {
      throw new ExportChecksumMismatchError(`Missing artifact '${file.path}' in bundle.`)
    }
    const computedSha = sha256Hex(content)
    if (computedSha !== file.sha256) {
      throw new ExportChecksumMismatchError(
        `SHA-256 mismatch for '${file.path}': expected ${file.sha256}, got ${computedSha}.`,
      )
    }

    if (file.format === 'json') {
      let parsed: unknown
      try {
        parsed = JSON.parse(content)
      } catch {
        throw new ExportChecksumMismatchError(`Invalid JSON in artifact '${file.path}'.`)
      }
      if (!Array.isArray(parsed)) {
        throw new ExportChecksumMismatchError(`Expected JSON array in '${file.path}'.`)
      }
      if (parsed.length !== file.rowCount) {
        throw new ExportChecksumMismatchError(
          `Row count mismatch in '${file.path}': manifest=${file.rowCount}, actual=${parsed.length}.`,
        )
      }
      for (const row of parsed) {
        const rowHtx =
          row && typeof row === 'object' ? (row as { htxProfileId?: unknown }).htxProfileId : undefined
        if (rowHtx !== expectedHtxProfileId) {
          throw new CrossTenantExportError(
            `Cross-tenant row detected in '${file.path}': expected '${expectedHtxProfileId}', got '${String(rowHtx)}'.`,
          )
        }
      }
      totalRows += parsed.length
    } else if (file.format === 'csv') {
      const parsedRows = parseCsvRows(content)
      if (parsedRows.length !== file.rowCount) {
        throw new ExportChecksumMismatchError(
          `Row count mismatch in '${file.path}': manifest=${file.rowCount}, actual=${parsedRows.length}.`,
        )
      }
      for (const row of parsedRows) {
        if (row.htxProfileId !== expectedHtxProfileId) {
          throw new CrossTenantExportError(
            `Cross-tenant row detected in '${file.path}': expected '${expectedHtxProfileId}', got '${row.htxProfileId}'.`,
          )
        }
      }
      totalRows += parsedRows.length
    } else {
      throw new ExportChecksumMismatchError(`Unsupported format '${String(file.format)}'.`)
    }
  }

  return {
    verified: true,
    htxProfileId: expectedHtxProfileId,
    fileCount: manifest.files.length,
    totalRows,
  }
}
