// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { DocumentLevel } from '@/domain/document/document-classification'
import type { DocumentKind, DocumentRecord, DocumentZone, ReviewState, SpaceZone, VersionRecord } from '@/domain/document/document-lifecycle'
import type { PublicationAction, PublicationDecision } from '@/domain/document/publication-rules'

export interface SpaceRecord {
  id: string
  htxProfileId: string
  zone: SpaceZone
  name: string
  slug: string
  ownerUserId: string
  dueOn: string | null
  status: 'ACTIVE' | 'CLOSED'
}

/** One document with its effective version and its newest version: what the catalogue and the assistant read. */
export interface CatalogRow {
  id: string
  title: string
  zone: DocumentZone
  docKind: DocumentKind
  classification: DocumentLevel
  aiAllowed: boolean
  state: DocumentRecord['state']
  spaceId: string | null
  createdById: string
  current: { versionId: string; versionNo: number; fileName: string; contentType: string; storageKey: string; etag: string | null; publishedAt: Date | null } | null
  latest: { versionId: string; versionNo: number; reviewState: ReviewState; createdById: string } | null
}

export interface PublicationRow {
  id: string
  action: PublicationAction
  versionId: string | null
  previousVersionId: string | null
  actorId: string
  at: Date
  note: string | null
}

export interface PublicationInput {
  htxProfileId: string
  documentId: string
  action: PublicationAction
  versionId: string | null
  expectedCurrentVersionId: string | null
  actorId: string
  note: string | null
  idempotencyKey: string
  requestHash: string
}

export type PublicationOutcome =
  | { decision: Exclude<PublicationDecision, 'stale' | 'key_reused'>; documentId: string; action: PublicationAction; versionId: string | null; versionNo: number | null; at: Date }
  | { decision: 'stale'; currentVersionId: string | null }
  | { decision: 'key_reused' }

export interface CloseSpaceInput {
  htxProfileId: string
  spaceId: string
  actorId: string
  note: string | null
  decisions: { documentId: string; decision: 'ARCHIVE' | 'DISCARD_REQUEST' }[]
}

/**
 * Everything the lifecycle stores. Every method takes the cooperative from the session and finds a record only inside it:
 * another cooperative's id is the same as an id that does not exist.
 */
export interface DocumentLifecyclePort {
  createSpace(input: { htxProfileId: string; zone: SpaceZone; name: string; slug: string; ownerUserId: string; dueOn: string | null; actorId: string }): Promise<SpaceRecord>
  findSpace(htxProfileId: string, id: string): Promise<SpaceRecord | null>
  listSpaces(htxProfileId: string): Promise<SpaceRecord[]>
  /** Returns the ids of the documents that still need a decision, or null once the space is closed. */
  closeSpace(input: CloseSpaceInput): Promise<{ missing: string[] } | null>

  createDocument(input: { htxProfileId: string; spaceId: string | null; zone: DocumentZone; title: string; docKind: DocumentKind; ownerUserId: string; actorId: string; classification?: DocumentLevel; state?: DocumentRecord['state'] }): Promise<DocumentRecord>
  findDocument(htxProfileId: string, id: string): Promise<DocumentRecord | null>
  listCatalog(htxProfileId: string): Promise<CatalogRow[]>
  setClassification(input: { htxProfileId: string; documentId: string; classification: DocumentLevel; aiAllowed: boolean | undefined; actorId: string; reason: string | null }): Promise<{ previous: DocumentLevel } | null>

  /** The number and the key are allocated under a lock on the document, so two uploads never share either. */
  createDraftVersion(input: { htxProfileId: string; documentId: string; actorId: string; fileName: string; contentType: string; changeNote: string | null; createdAt: Date; keyOf: (versionNo: number) => string }): Promise<VersionRecord | null>
  /** The classification of the managed document that adopted this flat key, or null when it was not adopted. */
  adoptedLevelOf(htxProfileId: string, fromKey: string): Promise<DocumentLevel | null>
  /** Creates the document and its first version together (adopting a file); null when the key was adopted before. */
  adoptDocument(input: { htxProfileId: string; zone: DocumentZone; title: string; ownerUserId: string; actorId: string; classification: DocumentLevel; fromKey: string; storageKey: string; fileName: string; contentType: string; sha256: string; sizeBytes: number; etag: string; documentId: string }): Promise<{ document: DocumentRecord; version: VersionRecord } | null>
  findVersion(htxProfileId: string, documentId: string, versionId: string): Promise<VersionRecord | null>
  listVersions(htxProfileId: string, documentId: string): Promise<VersionRecord[]>
  /** Writes the server-side hash, size and etag once; false when the version is not a DRAFT without them. */
  completeVersion(input: { htxProfileId: string; versionId: string; actorId: string; sha256: string; sizeBytes: number; etag: string }): Promise<boolean>
  submitVersion(htxProfileId: string, versionId: string, actorId: string): Promise<boolean>
  reviewVersion(input: { htxProfileId: string; versionId: string; reviewerId: string; decision: 'APPROVED' | 'REJECTED'; note: string | null }): Promise<boolean>

  findPublicationByKey(htxProfileId: string, documentId: string, idempotencyKey: string): Promise<(PublicationRow & { requestHash: string; versionNo: number | null }) | null>
  /** One transaction: lock the document, decide (publication-rules), move the pointer and append the row. */
  applyPublication(input: PublicationInput): Promise<PublicationOutcome>
  history(htxProfileId: string, documentId: string): Promise<PublicationRow[]>

  /** The current, published version of a PUBLIC document of the cooperative that has this key (the public certificate route), or null. */
  findPublishedPublicVersion(htxCode: string, key: string): Promise<{ documentId: string; versionNo: number; etag: string | null } | null>
}
