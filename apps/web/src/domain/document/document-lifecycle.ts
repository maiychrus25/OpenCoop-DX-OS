// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NotFoundError } from '@/domain/errors'
import { type DocumentLevel } from '@/domain/document/document-classification'

export const DOCUMENT_ZONES = ['PROJECTS', 'AREAS', 'RESOURCES', 'ARCHIVES'] as const
export type DocumentZone = typeof DOCUMENT_ZONES[number]
export const DOCUMENT_KINDS = ['GENERAL', 'SOP', 'FORM', 'RECORD'] as const
export type DocumentKind = typeof DOCUMENT_KINDS[number]
export type DocumentState = 'ACTIVE' | 'ARCHIVED' | 'WITHDRAWN'
export type ReviewState = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED'
export type SpaceZone = 'PROJECTS' | 'AREAS'

/** The folder under para/<htx>/ that holds the immutable object of every version of a managed document. */
export const STORE_SEGMENT = '_store'

/**
 * True when any segment of a key or folder is `_store`, also written percent-encoded (twice too), with another letter case or
 * as a run of separators. The storage is case-sensitive; the fence is not, because a refusal costs nothing.
 */
export function hasStoreSegment(key: string): boolean {
  let text = key
  for (let round = 0; round < 3; round++) {
    let decoded: string
    try { decoded = decodeURIComponent(text) } catch { break }
    if (decoded === text) break
    text = decoded
  }
  return [key, text].some((candidate) => candidate.split(/[\\/]+/).some((segment) => segment.replace(/[\s\0.]+$/, '').toLowerCase() === STORE_SEGMENT))
}

/** A key outside the namespace and a `_store` key answer the same 404, so the fence does not say what it hides. */
export function assertNotStoreKey(key: string): void {
  if (hasStoreSegment(key)) throw new NotFoundError('Document not found')
}

/** The only key a version ever has: it changes with every version, so no upload replaces a stored object. */
export function storeKey(htxCode: string, documentId: string, versionNo: number, fileName: string): string {
  return `para/${htxCode}/${STORE_SEGMENT}/${documentId}/v${String(versionNo).padStart(4, '0')}/${fileName}`
}

/** A file name that is safe as the last segment of a key (as the upload use case sanitises it). */
export function safeFileName(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9.\-_]/g, '_').replace(/^\.+/, '_')
  return cleaned.slice(0, 200) || 'file'
}

// Folders that belong to a business table (journal, disease reports, certificates, lots): they are never adopted as documents (design R-4).
const SYSTEM_FOLDERS = ['Areas/Journal/', 'Areas/Telegram/Disease/', 'Certificates/', 'Archives/Journals/', 'Archives/Disease_Photos/', 'Archives/disease-report-', 'Archives/Lô hàng đã xuất/']

/** The zone a flat key belongs to (the first folder after the cooperative root), or null for a system folder or anything else. */
export function zoneOfKey(key: string, htxCode: string): DocumentZone | null {
  const root = `para/${htxCode}/`
  if (!key.startsWith(root)) return null
  const rest = key.slice(root.length)
  if (SYSTEM_FOLDERS.some((folder) => rest.startsWith(folder))) return null
  const top = rest.split('/')[0]
  const zone = ({ Projects: 'PROJECTS', Areas: 'AREAS', Resources: 'RESOURCES', Archives: 'ARCHIVES' } as Record<string, DocumentZone>)[top]
  return zone && rest.includes('/') ? zone : null
}

/** A role other than officer and manager never reads or writes the lifecycle (internal documents stay closed to accountant and farmer before the pilot). */
export function isDocumentStaff(role: string): role is 'officer' | 'manager' {
  return role === 'officer' || role === 'manager'
}

export interface DocumentRecord {
  id: string
  htxProfileId: string
  spaceId: string | null
  zone: DocumentZone
  title: string
  docKind: DocumentKind
  classification: DocumentLevel
  aiAllowed: boolean
  ownerUserId: string | null
  currentVersionId: string | null
  state: DocumentState
  createdById: string
}

export interface VersionRecord {
  id: string
  documentId: string
  htxProfileId: string
  versionNo: number
  storageKey: string
  fileName: string
  contentType: string
  sizeBytes: number | null
  sha256: string | null
  etag: string | null
  reviewState: ReviewState
  createdById: string
  createdAt: Date
  reviewedById: string | null
  /** The flat key this version was copied from (adopt); such a version never had an upload policy. */
  adoptedFromKey: string | null
}
