// SPDX-FileCopyrightText: 2026 OpenTea Developers
// SPDX-License-Identifier: MIT

/** Client calls of the document lifecycle routes (WP07-02). Field names are the API's; the server decides every rule. */

export type DocumentLevel = 'PUBLIC' | 'INTERNAL' | 'CONFIDENTIAL' | 'SECRET'
export type DocumentState = 'ACTIVE' | 'WITHDRAWN' | 'ARCHIVED'
export type ReviewState = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED'
export type RagPhase = 'A' | 'B' | 'C'
export type DocumentZone = 'PROJECTS' | 'AREAS' | 'RESOURCES'

export interface CatalogDocument {
  id: string
  title: string
  zone: string
  doc_kind: string
  state: DocumentState
  space_id: string | null
  /** The effective level: an unlabelled document is reported as CONFIDENTIAL. */
  classification: DocumentLevel
  ai_allowed: boolean
  current_version: { id: string; version_no: number; file_name: string; effective_from: string | null } | null
  /** Visible to a manager always; to an officer only when the officer wrote it. */
  latest_version: { id: string; version_no: number; review_state: ReviewState } | null
}

export interface HistoryVersion {
  id: string
  version_no: number
  review_state: ReviewState
  created_by_id: string
  reviewed_by_id: string | null
  sha256: string | null
  size_bytes: number | null
  file_name: string
}

export interface DocumentHistory {
  document_id: string
  current_version_id: string | null
  versions: HistoryVersion[]
}

export interface RagDifferenceEntry {
  id: string
  level: DocumentLevel
}

export interface RagDifference {
  from: RagPhase
  to: RagPhase
  entering: RagDifferenceEntry[]
  leaving: RagDifferenceEntry[]
  legacy_files_entering: number
  legacy_files_leaving: number
}

export interface RagStatus {
  phase: RagPhase
  pending: { id: string; to_phase: RagPhase; requested_by_id: string; requested_at: string; difference: RagDifference } | null
  history: { seq: number; from_phase: RagPhase; to_phase: RagPhase; requested_by_id: string; approved_by_id: string; approved_at: string; difference: RagDifference }[]
}

export interface UploadGrant {
  version_id: string
  version_no: number
  uploadUrl: string
  fields: Record<string, string>
  key: string
  expiresIn: number
}

/** A failed call: the API's code and the extra fields of its error (for example `opens_at`, `current_version_id`). */
export class LifecycleError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details: Record<string, unknown> = {}) {
    super(message)
  }
}

async function call<T>(method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) {
    const error = (json?.error ?? {}) as Record<string, unknown>
    throw new LifecycleError(res.status, typeof error.code === 'string' ? error.code : `HTTP_${res.status}`, typeof error.message === 'string' ? error.message : '', error)
  }
  return json.data as T
}

export const lifecycleApi = {
  catalog: () => call<CatalogDocument[]>('GET', '/api/documents/catalog'),
  history: (id: string) => call<DocumentHistory>('GET', `/api/documents/${id}/history`),
  createDocument: (input: { title: string; zone: DocumentZone }) => call<{ id: string }>('POST', '/api/documents/create', input),
  adopt: (key: string) => call<{ document_id: string; version_no: number; classification: DocumentLevel; review_state: ReviewState }>('POST', '/api/documents/adopt', { key }),
  startVersion: (id: string, file: { fileName: string; contentType: string }) =>
    call<UploadGrant>('POST', `/api/documents/${id}/versions`, { file_name: file.fileName, content_type: file.contentType }),
  complete: (id: string, versionId: string) => call<{ sha256: string }>('POST', `/api/documents/${id}/versions/${versionId}/complete`),
  submit: (id: string, versionId: string) => call<{ review_state: ReviewState }>('POST', `/api/documents/${id}/versions/${versionId}/submit`),
  review: (id: string, versionId: string, decision: 'APPROVED' | 'REJECTED', note: string | null) =>
    call<{ review_state: ReviewState }>('POST', `/api/documents/${id}/versions/${versionId}/review`, { decision, note }),
  publish: (id: string, versionId: string, expectedCurrentVersionId: string | null, note: string | null) =>
    call<{ version_id: string }>('POST', `/api/documents/${id}/publish`, { version_id: versionId, expected_current_version_id: expectedCurrentVersionId, note }, { 'Idempotency-Key': crypto.randomUUID() }),
  withdraw: (id: string, expectedCurrentVersionId: string, note: string | null) =>
    call<unknown>('POST', `/api/documents/${id}/withdraw`, { expected_current_version_id: expectedCurrentVersionId, note }, { 'Idempotency-Key': crypto.randomUUID() }),
  classify: (id: string, classification: DocumentLevel, reason: string | null) =>
    call<{ classification: DocumentLevel }>('PUT', `/api/documents/${id}/classification`, { classification, ...(reason ? { reason } : {}) }),
  ragStatus: () => call<RagStatus>('GET', '/api/documents/rag-phase'),
  requestPhase: (toPhase: RagPhase) => call<{ id: string; from_phase: RagPhase; to_phase: RagPhase; difference: RagDifference }>('POST', '/api/documents/rag-phase', { to_phase: toPhase }),
  approvePhase: (requestId: string) => call<{ id: string }>('POST', `/api/documents/rag-phase/requests/${requestId}/approve`),
}

/** The file goes to storage with the POST policy the server signed: the form carries its fields and the file last. */
export async function uploadToStorage(grant: Pick<UploadGrant, 'uploadUrl' | 'fields'>, file: File): Promise<void> {
  const form = new FormData()
  Object.entries(grant.fields).forEach(([name, value]) => form.append(name, value))
  form.append('file', file)
  const res = await fetch(grant.uploadUrl, { method: 'POST', body: form })
  if (!res.ok) throw new LifecycleError(res.status, 'UPLOAD_FAILED', '')
}
