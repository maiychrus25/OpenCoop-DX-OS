// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

/** Client calls of the document lifecycle routes (WP07-02). Field names are the API's; the server decides every rule. */

import { postToStorage } from '@/components/features/document/DocumentView'

export type DocumentLevel = 'PUBLIC' | 'INTERNAL' | 'CONFIDENTIAL' | 'SECRET'
export type DocumentState = 'ACTIVE' | 'WITHDRAWN' | 'ARCHIVED'
export type ReviewState = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED'
export type RagPhase = 'A' | 'B' | 'C'
export type DocumentZone = 'PROJECTS' | 'AREAS' | 'RESOURCES'
export type SpaceZone = 'PROJECTS' | 'AREAS'

export interface CatalogDocument {
  id: string
  title: string
  zone: string
  doc_kind: string
  state: DocumentState
  space_id: string | null
  /** The stored level: a managed document always has one (NOT NULL in the database). */
  classification: DocumentLevel
  ai_allowed: boolean
  current_version: { id: string; version_no: number; file_name: string; effective_from: string | null } | null
  /** Visible to a manager always; to an officer only when the officer wrote it. */
  latest_version: { id: string; version_no: number; review_state: ReviewState } | null
}

export interface SpaceRow {
  id: string
  zone: SpaceZone
  name: string
  slug: string
  owner_user_id: string
  due_on: string | null
  status: 'ACTIVE' | 'CLOSED'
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

/** A failed call: the API's code and the extra fields of its error (for example `opens_at`, `missing`). Status 0 is no answer at all. */
export class LifecycleError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details: Record<string, unknown> = {}) {
    super(message)
  }
}

async function call<T>(method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(url, {
      method,
      headers: body === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new LifecycleError(0, 'NETWORK', '')
  }
  // A 2xx answer without a body is an answer, not a connection problem.
  const json = await res.json().catch(() => null)
  if (!res.ok) {
    const error = (json?.error ?? {}) as Record<string, unknown>
    throw new LifecycleError(res.status, typeof error.code === 'string' ? error.code : `HTTP_${res.status}`, typeof error.message === 'string' ? error.message : '', error)
  }
  return (json?.data ?? null) as T
}

/** `key` is the Idempotency-Key of the intent; the caller keeps it until the action succeeds, so a retry is the same request. */
export const lifecycleApi = {
  catalog: () => call<CatalogDocument[]>('GET', '/api/documents/catalog'),
  spaces: () => call<SpaceRow[]>('GET', '/api/documents/spaces'),
  createSpace: (input: { zone: SpaceZone; name: string; due_on?: string }) => call<SpaceRow>('POST', '/api/documents/spaces', input),
  closeSpace: (spaceId: string, decisions: { document_id: string; decision: 'ARCHIVE' | 'DISCARD_REQUEST' }[], note: string | null) =>
    call<{ space_id: string; status: 'CLOSED' }>('POST', `/api/documents/spaces/${spaceId}/close`, { decisions, note }),
  history: (id: string) => call<DocumentHistory>('GET', `/api/documents/${id}/history`),
  createDocument: (input: { title: string; zone: DocumentZone; space_id?: string }) => call<{ id: string }>('POST', '/api/documents/create', input),
  adopt: (key: string) => call<{ document_id: string; version_no: number; classification: DocumentLevel; review_state: ReviewState }>('POST', '/api/documents/adopt', { key }),
  startVersion: (id: string, file: { fileName: string; contentType: string }) =>
    call<UploadGrant>('POST', `/api/documents/${id}/versions`, { file_name: file.fileName, content_type: file.contentType }),
  complete: (id: string, versionId: string) => call<{ sha256: string }>('POST', `/api/documents/${id}/versions/${versionId}/complete`),
  submit: (id: string, versionId: string) => call<{ review_state: ReviewState }>('POST', `/api/documents/${id}/versions/${versionId}/submit`),
  review: (id: string, versionId: string, decision: 'APPROVED' | 'REJECTED', note: string | null) =>
    call<{ review_state: ReviewState }>('POST', `/api/documents/${id}/versions/${versionId}/review`, { decision, note }),
  versionUrl: (id: string, versionId: string) => call<{ url: string; expiresIn: number }>('GET', `/api/documents/${id}/versions/${versionId}/url`),
  publish: (id: string, versionId: string, expectedCurrentVersionId: string | null, note: string | null, key: string) =>
    call<{ version_id: string }>('POST', `/api/documents/${id}/publish`, { version_id: versionId, expected_current_version_id: expectedCurrentVersionId, note }, { 'Idempotency-Key': key }),
  withdraw: (id: string, expectedCurrentVersionId: string, note: string | null, key: string) =>
    call<unknown>('POST', `/api/documents/${id}/withdraw`, { expected_current_version_id: expectedCurrentVersionId, note }, { 'Idempotency-Key': key }),
  classify: (id: string, classification: DocumentLevel, reason: string | null) =>
    call<{ classification: DocumentLevel }>('PUT', `/api/documents/${id}/classification`, { classification, ...(reason ? { reason } : {}) }),
  ragStatus: () => call<RagStatus>('GET', '/api/documents/rag-phase'),
  requestPhase: (toPhase: RagPhase) => call<{ id: string; from_phase: RagPhase; to_phase: RagPhase; difference: RagDifference }>('POST', '/api/documents/rag-phase', { to_phase: toPhase }),
  approvePhase: (requestId: string) => call<{ id: string }>('POST', `/api/documents/rag-phase/requests/${requestId}/approve`),
}

/** The file goes to storage with the signed POST policy (the shared helper of the flat-file screen). */
export async function uploadToStorage(grant: Pick<UploadGrant, 'uploadUrl' | 'fields'>, file: File): Promise<void> {
  let res: Response
  try {
    res = await postToStorage(grant, file)
  } catch {
    throw new LifecycleError(0, 'NETWORK', '')
  }
  if (!res.ok) throw new LifecycleError(res.status, 'UPLOAD_FAILED', '')
}
