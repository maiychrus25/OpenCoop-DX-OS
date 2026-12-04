// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// In-memory stand-ins for the port and the object store of the document lifecycle. They follow the rules of the SQL repository
// (cooperative scoping, version numbers under a lock, the single decision function for publications) so the route and service tests
// exercise the real service logic; the SQL itself is covered by the real-Postgres suite.
import { createHash, randomUUID } from 'node:crypto'
import type { DocumentLevel } from '@/domain/document/document-classification'
import type { DocumentRecord, VersionRecord } from '@/domain/document/document-lifecycle'
import type { CatalogRow, DocumentLifecyclePort, PublicationRow, SpaceRecord } from '@/domain/document/ports/document-lifecycle.port'
import type { DocumentObjectStore, ScanStatus } from '@/domain/document/ports/document-object-store.port'
import type { ApprovePhaseOutcome, ApprovePhaseResult, DocumentRagPhasePort, RagMeasureReads, RagPhaseChange, RagPhaseRequest } from '@/domain/document/ports/document-rag-phase.port'
import { isAdjacentPhase, type RagDifference, type RagPhase } from '@/domain/document/rag-scope'
import { decidePublication } from '@/domain/document/publication-rules'
import { ConflictError, NotFoundError } from '@/domain/errors'

type StoredVersion = VersionRecord & { changeNote: string | null }
type StoredPublication = PublicationRow & { documentId: string; htxProfileId: string; idempotencyKey: string; requestHash: string; versionNo: number | null }

export class FakeObjectStore implements DocumentObjectStore {
  objects = new Map<string, { bytes: Buffer; etag: string; contentType: string }>()
  scans = new Map<string, ScanStatus>()
  copies: [string, string][] = []

  /** What the browser does with the signed policy. */
  put(key: string, content: string | Buffer, contentType = 'text/markdown', scan: ScanStatus = 'clean') {
    const bytes = Buffer.from(content)
    this.objects.set(key, { bytes, etag: createHash('md5').update(bytes).digest('hex'), contentType })
    this.scans.set(key, scan)
  }
  async stat(key: string) { const o = this.objects.get(key); return o ? { etag: o.etag, size: o.bytes.length, contentType: o.contentType } : null }
  async download(key: string) { const o = this.objects.get(key); if (!o) throw new Error('no object'); return o.bytes }
  async copy(from: string, to: string) { const o = this.objects.get(from); if (!o) throw new Error('no source'); this.copies.push([from, to]); this.put(to, o.bytes, o.contentType, 'pending') }
  async uploadPolicy(key: string) { return { url: 'https://storage/upload', fields: { key }, key } }
  async downloadUrl(key: string) { return `https://storage/${key}` }
  async scanStatus(key: string): Promise<ScanStatus> { return this.scans.get(key) ?? 'pending' }
}

export class FakeLifecyclePort implements DocumentLifecyclePort {
  spaces: SpaceRecord[] = []
  documents: DocumentRecord[] = []
  versions: StoredVersion[] = []
  publications: StoredPublication[] = []
  classifications: { documentId: string; classification: DocumentLevel; reason: string | null }[] = []
  publishCalls = 0

  async createSpace(input: Parameters<DocumentLifecyclePort['createSpace']>[0]) {
    const space: SpaceRecord = { id: randomUUID(), htxProfileId: input.htxProfileId, zone: input.zone, name: input.name, slug: input.slug, ownerUserId: input.ownerUserId, dueOn: input.dueOn, status: 'ACTIVE' }
    this.spaces.push(space)
    return space
  }
  async findSpace(htx: string, id: string) { return this.spaces.find((s) => s.id === id && s.htxProfileId === htx) ?? null }
  async listSpaces(htx: string) { return this.spaces.filter((s) => s.htxProfileId === htx) }
  async closeSpace(input: Parameters<DocumentLifecyclePort['closeSpace']>[0]) {
    const open = this.documents.filter((d) => d.spaceId === input.spaceId && d.htxProfileId === input.htxProfileId && d.state !== 'ARCHIVED')
    const decided = new Set(input.decisions.map((d) => d.documentId))
    const missing = open.filter((d) => !decided.has(d.id)).map((d) => d.id)
    if (missing.length) return { missing }
    for (const d of open) { d.zone = 'ARCHIVES'; d.state = 'ARCHIVED' }
    const space = this.spaces.find((s) => s.id === input.spaceId)
    if (space) space.status = 'CLOSED'
    return null
  }

  async createDocument(input: Parameters<DocumentLifecyclePort['createDocument']>[0]) {
    if (input.spaceId && this.spaces.find((space) => space.id === input.spaceId)?.status !== 'ACTIVE') throw new ConflictError('SPACE_CLOSED', 'closed')
    const doc: DocumentRecord = {
      id: randomUUID(), htxProfileId: input.htxProfileId, spaceId: input.spaceId, zone: input.zone, title: input.title, docKind: input.docKind,
      classification: input.classification ?? 'CONFIDENTIAL', aiAllowed: true, ownerUserId: input.ownerUserId, currentVersionId: null, state: input.state ?? 'ACTIVE', createdById: input.actorId,
    }
    this.documents.push(doc)
    return doc
  }
  async findDocument(htx: string, id: string) { return this.documents.find((d) => d.id === id && d.htxProfileId === htx) ?? null }
  async listCatalog(htx: string): Promise<CatalogRow[]> {
    return this.documents.filter((d) => d.htxProfileId === htx).map((d) => {
      const mine = this.versions.filter((v) => v.documentId === d.id).sort((a, b) => a.versionNo - b.versionNo)
      const current = mine.find((v) => v.id === d.currentVersionId)
      const latest = mine[mine.length - 1]
      const published = this.publications.filter((p) => p.documentId === d.id && p.versionId === d.currentVersionId && p.action === 'PUBLISH').pop()
      return {
        id: d.id, title: d.title, zone: d.zone, docKind: d.docKind, classification: d.classification, aiAllowed: d.aiAllowed, state: d.state, spaceId: d.spaceId, createdById: d.createdById,
        current: current ? { versionId: current.id, versionNo: current.versionNo, fileName: current.fileName, contentType: current.contentType, storageKey: current.storageKey, etag: current.etag, publishedAt: published?.at ?? null } : null,
        latest: latest ? { versionId: latest.id, versionNo: latest.versionNo, reviewState: latest.reviewState, createdById: latest.createdById } : null,
      }
    })
  }
  async setClassification(input: Parameters<DocumentLifecyclePort['setClassification']>[0]) {
    const doc = await this.findDocument(input.htxProfileId, input.documentId)
    if (!doc) return null
    const previous = doc.classification
    doc.classification = input.classification
    if (input.aiAllowed !== undefined) doc.aiAllowed = input.aiAllowed
    this.classifications.push({ documentId: doc.id, classification: input.classification, reason: input.reason })
    return { previous }
  }

  private newVersion(input: { htxProfileId: string; documentId: string; versionNo: number; storageKey: string; fileName: string; contentType: string; actorId: string; createdAt?: Date }): StoredVersion {
    const version: StoredVersion = {
      id: randomUUID(), documentId: input.documentId, htxProfileId: input.htxProfileId, versionNo: input.versionNo, storageKey: input.storageKey, fileName: input.fileName,
      contentType: input.contentType, sizeBytes: null, sha256: null, etag: null, reviewState: 'DRAFT', createdById: input.actorId, createdAt: input.createdAt ?? new Date(), reviewedById: null, adoptedFromKey: null, changeNote: null,
    }
    this.versions.push(version)
    return version
  }
  async createDraftVersion(input: Parameters<DocumentLifecyclePort['createDraftVersion']>[0]) {
    const doc = await this.findDocument(input.htxProfileId, input.documentId)
    if (!doc || doc.state === 'ARCHIVED') return null
    const versionNo = this.versions.filter((v) => v.documentId === doc.id).length + 1
    return this.newVersion({ ...input, versionNo, storageKey: input.keyOf(versionNo) })
  }
  async adoptedLevelOf(htx: string, fromKey: string) {
    const version = this.versions.find((v) => v.htxProfileId === htx && v.adoptedFromKey === fromKey)
    return version ? this.documents.find((d) => d.id === version.documentId)?.classification ?? null : null
  }
  async adoptDocument(input: Parameters<DocumentLifecyclePort['adoptDocument']>[0]) {
    if (this.versions.some((v) => v.htxProfileId === input.htxProfileId && v.adoptedFromKey === input.fromKey)) return null
    const document = await this.createDocument({ htxProfileId: input.htxProfileId, spaceId: null, zone: input.zone, title: input.title, docKind: 'GENERAL', ownerUserId: input.ownerUserId, actorId: input.actorId, classification: input.classification, state: input.zone === 'ARCHIVES' ? 'ARCHIVED' : 'ACTIVE' })
    document.id = input.documentId
    const version = this.newVersion({ htxProfileId: input.htxProfileId, documentId: input.documentId, versionNo: 1, storageKey: input.storageKey, fileName: input.fileName, contentType: input.contentType, actorId: input.actorId })
    Object.assign(version, { sha256: input.sha256, sizeBytes: input.sizeBytes, etag: input.etag, adoptedFromKey: input.fromKey })
    return { document, version }
  }
  async findVersion(htx: string, documentId: string, versionId: string) { return this.versions.find((v) => v.id === versionId && v.documentId === documentId && v.htxProfileId === htx) ?? null }
  async listVersions(htx: string, documentId: string) { return this.versions.filter((v) => v.documentId === documentId && v.htxProfileId === htx) }
  async completeVersion(input: Parameters<DocumentLifecyclePort['completeVersion']>[0]) {
    const v = this.versions.find((x) => x.id === input.versionId && x.htxProfileId === input.htxProfileId)
    if (!v || v.reviewState !== 'DRAFT' || v.sha256) return false
    Object.assign(v, { sha256: input.sha256, sizeBytes: input.sizeBytes, etag: input.etag })
    return true
  }
  async submitVersion(htx: string, versionId: string, _actorId: string) {
    const v = this.versions.find((x) => x.id === versionId && x.htxProfileId === htx)
    if (!v || v.reviewState !== 'DRAFT' || !v.sha256) return false
    v.reviewState = 'SUBMITTED'
    return true
  }
  async reviewVersion(input: Parameters<DocumentLifecyclePort['reviewVersion']>[0]) {
    const v = this.versions.find((x) => x.id === input.versionId && x.htxProfileId === input.htxProfileId)
    if (!v || v.reviewState !== 'SUBMITTED' || v.createdById === input.reviewerId) return false
    v.reviewState = input.decision
    v.reviewedById = input.reviewerId
    return true
  }

  private asRow(p: StoredPublication) { return { ...p } }
  async findPublicationByKey(htx: string, documentId: string, key: string) {
    const p = this.publications.find((x) => x.htxProfileId === htx && x.documentId === documentId && x.idempotencyKey === key)
    return p ? this.asRow(p) : null
  }
  async applyPublication(input: Parameters<DocumentLifecyclePort['applyPublication']>[0]) {
    this.publishCalls++
    const doc = await this.findDocument(input.htxProfileId, input.documentId)
    if (!doc) throw new NotFoundError('Document not found')
    const existing = this.publications.find((p) => p.documentId === input.documentId && p.idempotencyKey === input.idempotencyKey) ?? null
    const decision = decidePublication({ existing, requestHash: input.requestHash, expectedCurrentVersionId: input.expectedCurrentVersionId, actualCurrentVersionId: doc.currentVersionId })
    if (decision === 'key_reused') return { decision } as const
    if (decision === 'stale') return { decision, currentVersionId: doc.currentVersionId } as const
    if (decision === 'replay' && existing) return { decision, documentId: input.documentId, action: existing.action, versionId: existing.versionId, versionNo: existing.versionNo, at: existing.at } as const
    const version = input.versionId ? this.versions.find((v) => v.id === input.versionId) : undefined
    const publication: StoredPublication = {
      id: randomUUID(), documentId: input.documentId, htxProfileId: input.htxProfileId, action: input.action, versionId: input.versionId, previousVersionId: doc.currentVersionId,
      actorId: input.actorId, at: new Date(), note: input.note, idempotencyKey: input.idempotencyKey, requestHash: input.requestHash, versionNo: version?.versionNo ?? null,
    }
    this.publications.push(publication)
    doc.currentVersionId = input.action === 'PUBLISH' ? input.versionId : null
    doc.state = input.action === 'PUBLISH' ? 'ACTIVE' : 'WITHDRAWN'
    return { decision: 'apply', documentId: input.documentId, action: input.action, versionId: input.versionId, versionNo: publication.versionNo, at: publication.at } as const
  }
  async history(htx: string, documentId: string) { return this.publications.filter((p) => p.htxProfileId === htx && p.documentId === documentId).map((p) => this.asRow(p)) }
  async findPublishedPublicVersion(_htxCode: string, key: string) {
    for (const d of this.documents) {
      const v = this.versions.find((x) => x.id === d.currentVersionId && x.storageKey === key && x.reviewState === 'APPROVED')
      if (d.classification === 'PUBLIC' && d.state === 'ACTIVE' && v) return { documentId: d.id, versionNo: v.versionNo, etag: v.etag }
    }
    return null
  }
}

/** In-memory phase record with the rules of the SQL repository: one pending request, adjacent steps, two people, append-only changes. */
export class FakeRagPhasePort implements DocumentRagPhasePort {
  requests: (RagPhaseRequest & { htxProfileId: string })[] = []
  changes: (RagPhaseChange & { htxProfileId: string })[] = []
  labelledFlatFiles = 0
  adopted = new Map<string, DocumentLevel>()
  /** What the approving transaction reads the catalogue through (the lifecycle fake, set by the test). */
  catalog: () => Promise<CatalogRow[]> = async () => []

  async currentPhase(htx: string): Promise<RagPhase> { return this.changes.filter((c) => c.htxProfileId === htx).at(-1)?.toPhase ?? 'A' }
  async pendingRequest(htx: string) { return this.requests.find((r) => r.htxProfileId === htx && r.status === 'PENDING') ?? null }
  async findRequest(htx: string, id: string) { return this.requests.find((r) => r.htxProfileId === htx && r.id === id) ?? null }
  async history(htx: string) { return this.changes.filter((c) => c.htxProfileId === htx) }
  async createRequest(input: { htxProfileId: string; toPhase: RagPhase; requestedById: string; difference: RagDifference }) {
    for (const r of this.requests) if (r.htxProfileId === input.htxProfileId && r.status === 'PENDING') r.status = 'SUPERSEDED'
    const request = { id: randomUUID(), htxProfileId: input.htxProfileId, toPhase: input.toPhase, status: 'PENDING' as const, requestedById: input.requestedById, requestedAt: new Date(), difference: input.difference }
    this.requests.push(request)
    return request
  }
  async approveRequest(input: { htxProfileId: string; requestId: string; approverId: string; measure: (from: RagPhase, to: RagPhase, reads: RagMeasureReads) => Promise<RagDifference> }): Promise<ApprovePhaseResult> {
    const refused = (outcome: ApprovePhaseOutcome): ApprovePhaseResult => ({ outcome, from: null, difference: null })
    const request = await this.findRequest(input.htxProfileId, input.requestId)
    if (!request) return refused('not_found')
    if (request.status !== 'PENDING') return refused('not_pending')
    if (request.requestedById === input.approverId) return refused('self_approval')
    const from = await this.currentPhase(input.htxProfileId)
    if (!isAdjacentPhase(from, request.toPhase)) return refused('not_adjacent')
    const difference = await input.measure(from, request.toPhase, { catalog: this.catalog, countLabelledFlatFiles: async () => this.labelledFlatFiles })
    this.changes.push({ id: randomUUID(), htxProfileId: input.htxProfileId, seq: this.changes.length + 1, fromPhase: from, toPhase: request.toPhase, requestedById: request.requestedById, approvedById: input.approverId, approvedAt: new Date(), difference })
    request.status = 'APPROVED'
    return { outcome: 'approved', from, difference }
  }
  async countLabelledFlatFiles() { return this.labelledFlatFiles }
  async adoptedFlatLevels() { return this.adopted as ReadonlyMap<string, DocumentLevel> }
}
