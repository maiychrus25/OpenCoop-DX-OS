// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { createHash, randomUUID } from 'node:crypto'
import { canSignDocument, documentLabelKey, type DocumentLevel } from '@/domain/document/document-classification'
import { FOLDER_MARKER, documentDisplayName } from '@/domain/document/document-key'
import { assertNotStoreKey, isDocumentStaff, safeFileName, storeKey, zoneOfKey, type DocumentKind, type DocumentRecord, type DocumentZone, type SpaceZone, type VersionRecord } from '@/domain/document/document-lifecycle'
import { isAllowedDocumentType } from '@/domain/document/document-types'
import { effectiveDocumentLevel, effectiveFlatLevel, isLowerLevel, SEED_TEMPLATE_LEVEL } from '@/domain/document/effective-level'
import { assertInDocumentRoot } from '@/domain/document/document-namespace'
import type { CatalogRow, DocumentLifecyclePort, SpaceRecord } from '@/domain/document/ports/document-lifecycle.port'
import type { DocumentObjectStore } from '@/domain/document/ports/document-object-store.port'
import { publishProblem, reviewProblem, submitProblem, type PublicationAction } from '@/domain/document/publication-rules'
import { isSeedTemplate, seedPathOf } from '@/domain/document/seed-templates'
import { logger } from '@/lib/logger'
import { ConflictError, ForbiddenError, NotFoundError, UnprocessableError, ValidationError } from '@/domain/errors'
import { DOCUMENT_MAX_BYTES } from './generate-document-upload-url.usecase'

/** The person and the cooperative, both from the session (never from the request). */
export interface LifecycleActor {
  userId: string
  role: string
  htxCode: string
  htxProfileId: string
}

export interface PublicationResult {
  document_id: string
  version_id: string | null
  version_no: number | null
  action: PublicationAction
  effective_from: string
  replayed: boolean
}

const UPLOAD_SECONDS = 900
/** Added to the upload window before a publish, for the skew between two web machines. */
const WINDOW_MARGIN_SECONDS = 60
const READ_SECONDS = 900
const sha256Of = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')

function slugOf(name: string): string {
  return name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'space'
}

export class DocumentLifecycleService {
  constructor(
    private readonly port: DocumentLifecyclePort,
    private readonly store: DocumentObjectStore,
    /** The labels of the flat files (core.document_labels): a file adopted with a label keeps it as its classification. */
    private readonly loadLabels: (htxCode: string, keys: string[]) => Promise<ReadonlyMap<string, DocumentLevel>>,
    /** The one clock of the upload window: it stamps a version when it is made and judges the window when it is published. */
    private readonly now: () => Date = () => new Date(),
  ) {}

  // ---- who may do what ---------------------------------------------------------------------------------------------

  private assertStaff(actor: LifecycleActor): void {
    if (!isDocumentStaff(actor.role)) throw new ForbiddenError('Chỉ cán bộ và quản lý HTX được dùng kho tài liệu.')
  }

  private assertManager(actor: LifecycleActor): void {
    if (actor.role !== 'manager') throw new ForbiddenError('Chỉ quản lý HTX được thực hiện thao tác này.')
  }

  /** A document of this cooperative, or 404. A SECRET document does not exist for an officer: its name could give the content away. */
  private async documentOf(actor: LifecycleActor, documentId: string): Promise<DocumentRecord> {
    const document = await this.port.findDocument(actor.htxProfileId, documentId)
    if (!document || (actor.role !== 'manager' && !this.visibleTo(document.classification, actor))) throw new NotFoundError('Không tìm thấy tài liệu')
    return document
  }

  private visibleTo(level: DocumentLevel, actor: LifecycleActor): boolean {
    return canSignDocument(level, actor.role === 'manager' ? 'manager' : 'member')
  }

  private async versionOf(actor: LifecycleActor, documentId: string, versionId: string): Promise<VersionRecord> {
    const version = await this.port.findVersion(actor.htxProfileId, documentId, versionId)
    if (!version) throw new NotFoundError('Không tìm thấy phiên bản')
    return version
  }

  // ---- spaces --------------------------------------------------------------------------------------------------------

  async createSpace(actor: LifecycleActor, input: { zone: SpaceZone; name: string; dueOn: string | null }): Promise<SpaceRecord> {
    this.assertManager(actor)
    if (input.zone === 'PROJECTS' && !input.dueOn) throw new ValidationError('Một dự án cần có hạn (due_on).', 'DUE_DATE_REQUIRED')
    return this.port.createSpace({ htxProfileId: actor.htxProfileId, zone: input.zone, name: input.name, slug: slugOf(input.name), ownerUserId: actor.userId, dueOn: input.dueOn, actorId: actor.userId })
  }

  async listSpaces(actor: LifecycleActor): Promise<SpaceRecord[]> {
    this.assertStaff(actor)
    return this.port.listSpaces(actor.htxProfileId)
  }

  /** Every open document needs one decision; closing deletes nothing (design 4.2: ARCHIVE or DISCARD_REQUEST here, PROMOTE is not built). */
  async closeSpace(actor: LifecycleActor, spaceId: string, decisions: { documentId: string; decision: 'ARCHIVE' | 'DISCARD_REQUEST' }[], note: string | null): Promise<void> {
    this.assertManager(actor)
    const space = await this.port.findSpace(actor.htxProfileId, spaceId)
    if (!space) throw new NotFoundError('Không tìm thấy không gian')
    if (space.zone !== 'PROJECTS') throw new ValidationError('Chỉ dự án mới được đóng.', 'ONLY_PROJECTS_CLOSE')
    if (space.status === 'CLOSED') throw new ConflictError('SPACE_CLOSED', 'Dự án đã đóng.')
    const result = await this.port.closeSpace({ htxProfileId: actor.htxProfileId, spaceId, actorId: actor.userId, note, decisions })
    if (result) throw new ConflictError('DECISION_MISSING', 'Mỗi tài liệu trong dự án cần một quyết định trước khi đóng.', { missing: result.missing })
  }

  // ---- documents -----------------------------------------------------------------------------------------------------

  async createDocument(actor: LifecycleActor, input: { title: string; zone: Exclude<DocumentZone, 'ARCHIVES'>; docKind: DocumentKind; spaceId: string | null }): Promise<DocumentRecord> {
    this.assertStaff(actor)
    if (input.spaceId) {
      const space = await this.port.findSpace(actor.htxProfileId, input.spaceId)
      if (!space) throw new NotFoundError('Không tìm thấy không gian')
      if (space.status !== 'ACTIVE') throw new ConflictError('SPACE_CLOSED', 'Dự án đã đóng.')
      if (space.zone !== input.zone) throw new ValidationError('Tài liệu phải cùng ngăn với không gian.', 'ZONE_MISMATCH')
    }
    if (input.zone === 'RESOURCES' && input.spaceId) throw new ValidationError('Tài nguyên không thuộc không gian nào.', 'ZONE_MISMATCH')
    return this.port.createDocument({ htxProfileId: actor.htxProfileId, spaceId: input.spaceId, zone: input.zone, title: input.title, docKind: input.docKind, ownerUserId: actor.userId, actorId: actor.userId })
  }

  /** Manager only. Lowering the level needs a reason, and the reason goes into the audit event of the change. */
  async classify(actor: LifecycleActor, documentId: string, input: { classification: DocumentLevel; aiAllowed?: boolean; reason?: string }) {
    this.assertManager(actor)
    const document = await this.documentOf(actor, documentId)
    const lowering = isLowerLevel(input.classification, document.classification)
    if (lowering && !input.reason?.trim()) throw new ValidationError('Hạ mức phân loại cần nêu lý do.', 'REASON_REQUIRED')
    // One person cannot write a version and then lower its level: the author of any version needs another manager for that (raising is open).
    if (lowering && (await this.port.listVersions(actor.htxProfileId, documentId)).some((version) => version.createdById === actor.userId)) {
      throw new ForbiddenError('Người đã soạn một phiên bản của tài liệu này không được tự hạ mức phân loại; cần một quản lý khác.', 'SELF_APPROVAL_FORBIDDEN')
    }
    const done = await this.port.setClassification({ htxProfileId: actor.htxProfileId, documentId, classification: input.classification, aiAllowed: input.aiAllowed, actorId: actor.userId, reason: input.reason?.trim() || null })
    if (!done) throw new NotFoundError('Không tìm thấy tài liệu')
    return { document_id: documentId, classification: input.classification, previous_classification: done.previous }
  }

  /** Copies an existing flat file into the store as version 1 (a DRAFT: it still needs another person's review and a manager's publish). */
  async adopt(actor: LifecycleActor, input: { key: string; title?: string }) {
    this.assertStaff(actor)
    assertInDocumentRoot(input.key, actor.htxCode)
    assertNotStoreKey(input.key)
    const zone = zoneOfKey(input.key, actor.htxCode)
    const last = input.key.split('/').pop() ?? ''
    if (!zone || input.key.endsWith('/') || last === FOLDER_MARKER || input.key !== documentLabelKey(input.key)) {
      throw new ValidationError('Cần chọn một tệp tài liệu gốc trong Projects, Areas, Resources hoặc Archives.', 'ADOPT_NOT_ALLOWED')
    }
    // A missing key, a key the caller may not read and a key adopted into a document the caller may not read all do the same three reads
    // and get the same answer. The level is the stricter of the label and the document the file was adopted into (effectiveFlatLevel).
    const source = await this.store.stat(input.key)
    const label = (await this.loadLabels(actor.htxCode, [input.key])).get(input.key)
    const adoptedLevel = await this.port.adoptedLevelOf(actor.htxProfileId, input.key)
    if (!source || !canSignDocument(effectiveFlatLevel(input.key, label, adoptedLevel), actor.role === 'manager' ? 'manager' : 'member')) {
      throw new NotFoundError('Không tìm thấy tài liệu')
    }
    // Answered before anything is copied, so no orphan copy is left.
    if (adoptedLevel) throw new ConflictError('ALREADY_ADOPTED', 'Tệp này đã được nhận nuôi thành tài liệu quản lý.')
    if (source.size > DOCUMENT_MAX_BYTES) throw new UnprocessableError('FILE_TOO_LARGE', 'Tệp lớn hơn giới hạn của kho tài liệu.')

    const documentId = randomUUID()
    const fileName = safeFileName(documentDisplayName(last))
    const target = storeKey(actor.htxCode, documentId, 1, fileName)
    await this.store.copy(input.key, target)
    // The hash and the size are those of the copy that is now in the store, read on the server.
    const bytes = await this.store.download(target)
    const copied = await this.store.stat(target)
    if (!copied) throw new ConflictError('COPY_MISSING', 'Không sao chép được tệp, hãy thử lại.')
    const sha256 = sha256Of(bytes)

    // An existing label becomes the classification; without one the file is CONFIDENTIAL, except a seed template (path and sha256).
    const level = label ?? (isSeedTemplate(seedPathOf(input.key, actor.htxCode), sha256) ? SEED_TEMPLATE_LEVEL : effectiveDocumentLevel({ managed: false, key: input.key }))
    const adopted = await this.port.adoptDocument({
      htxProfileId: actor.htxProfileId, zone, title: input.title ?? documentDisplayName(last), ownerUserId: actor.userId, actorId: actor.userId, classification: level,
      fromKey: input.key, storageKey: target, fileName, contentType: source.contentType || 'application/octet-stream', sha256, sizeBytes: bytes.length, etag: copied.etag, documentId,
    })
    // The copy is left in place: nothing in this slice deletes an object, and it is not listed by any document.
    if (!adopted) throw new ConflictError('ALREADY_ADOPTED', 'Tệp này đã được nhận nuôi thành tài liệu quản lý.')
    return { document_id: adopted.document.id, version_id: adopted.version.id, version_no: 1, classification: level, review_state: adopted.version.reviewState }
  }

  // ---- versions ------------------------------------------------------------------------------------------------------

  async startVersion(actor: LifecycleActor, documentId: string, input: { fileName: string; contentType: string; changeNote: string | null }) {
    this.assertStaff(actor)
    const document = await this.documentOf(actor, documentId)
    if (document.state === 'ARCHIVED') throw new ConflictError('DOCUMENT_ARCHIVED', 'Tài liệu đã lưu trữ, chỉ để đọc.')
    if (document.spaceId) {
      const space = await this.port.findSpace(actor.htxProfileId, document.spaceId)
      if (space && space.status !== 'ACTIVE') throw new ConflictError('SPACE_CLOSED', 'Dự án đã đóng.')
    }
    if (!isAllowedDocumentType(input.contentType) || input.contentType === 'application/x-directory') {
      throw new ValidationError('Loại tệp này không được tải lên kho tài liệu.', 'DOCUMENT_TYPE_NOT_ALLOWED')
    }
    const fileName = safeFileName(input.fileName)
    const version = await this.port.createDraftVersion({
      htxProfileId: actor.htxProfileId, documentId, actorId: actor.userId, fileName, contentType: input.contentType, changeNote: input.changeNote, createdAt: this.now(),
      keyOf: (versionNo) => storeKey(actor.htxCode, documentId, versionNo, fileName),
    })
    if (!version) throw new ConflictError('DOCUMENT_NOT_WRITABLE', 'Tài liệu không nhận phiên bản mới.')
    const grant = await this.store.uploadPolicy(version.storageKey, { contentType: input.contentType, maxBytes: DOCUMENT_MAX_BYTES, expiresIn: UPLOAD_SECONDS })
    return { version_id: version.id, version_no: version.versionNo, uploadUrl: grant.url, fields: grant.fields, key: grant.key, expiresIn: UPLOAD_SECONDS }
  }

  /** The author asks the server to read the object: size and hash are the server's, never the client's. */
  async completeVersion(actor: LifecycleActor, documentId: string, versionId: string) {
    this.assertStaff(actor)
    await this.documentOf(actor, documentId)
    const version = await this.versionOf(actor, documentId, versionId)
    if (version.createdById !== actor.userId) throw new ForbiddenError('Chỉ người soạn mới hoàn tất tải lên.')
    if (version.sha256) return { version_id: version.id, sha256: version.sha256, size_bytes: version.sizeBytes, completed: true }
    const object = await this.store.stat(version.storageKey)
    if (!object) throw new ConflictError('UPLOAD_MISSING', 'Chưa thấy tệp trong kho; hãy tải lên trước.')
    if (object.size > DOCUMENT_MAX_BYTES) throw new UnprocessableError('FILE_TOO_LARGE', 'Tệp lớn hơn giới hạn của kho tài liệu.')
    const bytes = await this.store.download(version.storageKey)
    const after = await this.store.stat(version.storageKey)
    if (!after || after.etag !== object.etag) throw new ConflictError('OBJECT_CHANGED', 'Tệp đổi trong lúc đọc, hãy hoàn tất lại.')
    const sha256 = sha256Of(bytes)
    if (!(await this.port.completeVersion({ htxProfileId: actor.htxProfileId, versionId, actorId: actor.userId, sha256, sizeBytes: bytes.length, etag: object.etag }))) {
      throw new ConflictError('ALREADY_COMPLETED', 'Phiên bản này đã hoàn tất.')
    }
    return { version_id: version.id, sha256, size_bytes: bytes.length, completed: true }
  }

  async submitVersion(actor: LifecycleActor, documentId: string, versionId: string) {
    this.assertStaff(actor)
    await this.documentOf(actor, documentId)
    const version = await this.versionOf(actor, documentId, versionId)
    const problem = submitProblem(version, actor.userId)
    if (problem === 'NOT_AUTHOR') throw new ForbiddenError('Chỉ người soạn mới gửi duyệt phiên bản của mình.')
    if (problem === 'NOT_DRAFT') throw new ConflictError('NOT_DRAFT', 'Phiên bản này không còn là bản nháp.')
    if (problem === 'NOT_COMPLETED') throw new ConflictError('UPLOAD_NOT_COMPLETED', 'Hãy hoàn tất tải lên trước khi gửi duyệt.')
    await this.assertIntact(version)
    if (!(await this.port.submitVersion(actor.htxProfileId, versionId, actor.userId))) throw new ConflictError('NOT_DRAFT', 'Phiên bản này không còn là bản nháp.')
    return { version_id: versionId, review_state: 'SUBMITTED' as const }
  }

  /** No self-approval: the author never reviews, also when there is one manager only (a manager's own draft waits for another manager). */
  async reviewVersion(actor: LifecycleActor, documentId: string, versionId: string, input: { decision: 'APPROVED' | 'REJECTED'; note: string | null }) {
    this.assertManager(actor)
    await this.documentOf(actor, documentId)
    const version = await this.versionOf(actor, documentId, versionId)
    const problem = reviewProblem(version, actor.userId)
    if (problem === 'SELF_REVIEW') throw new ForbiddenError('Người soạn không được tự duyệt phiên bản của mình; cần một quản lý khác.', 'SELF_APPROVAL_FORBIDDEN')
    if (problem === 'NOT_SUBMITTED') throw new ConflictError('NOT_SUBMITTED', 'Phiên bản này chưa được gửi duyệt.')
    if (input.decision === 'REJECTED' && !input.note?.trim()) throw new ValidationError('Từ chối cần nêu lý do.', 'REASON_REQUIRED')
    if (!(await this.port.reviewVersion({ htxProfileId: actor.htxProfileId, versionId, reviewerId: actor.userId, decision: input.decision, note: input.note }))) {
      throw new ConflictError('NOT_SUBMITTED', 'Phiên bản này chưa được gửi duyệt.')
    }
    return { version_id: versionId, review_state: input.decision }
  }

  // ---- publication ---------------------------------------------------------------------------------------------------

  publish(actor: LifecycleActor, documentId: string, input: { versionId: string; expectedCurrentVersionId: string | null; note: string | null; idempotencyKey: string }) {
    return this.changePublication(actor, documentId, 'PUBLISH', { ...input, versionId: input.versionId })
  }

  withdraw(actor: LifecycleActor, documentId: string, input: { expectedCurrentVersionId: string | null; note: string | null; idempotencyKey: string }) {
    return this.changePublication(actor, documentId, 'WITHDRAW', { ...input, versionId: null })
  }

  private async changePublication(
    actor: LifecycleActor, documentId: string, action: PublicationAction,
    input: { versionId: string | null; expectedCurrentVersionId: string | null; note: string | null; idempotencyKey: string },
  ): Promise<PublicationResult> {
    this.assertManager(actor)
    const document = await this.documentOf(actor, documentId)
    const requestHash = sha256Of(JSON.stringify({ action, version_id: input.versionId, expected_current_version_id: input.expectedCurrentVersionId, note: input.note }))

    // The key is looked up first: a replay of a publish that already succeeded carries the old expected version and still gets its stored result.
    const earlier = await this.port.findPublicationByKey(actor.htxProfileId, documentId, input.idempotencyKey)
    if (earlier) {
      if (earlier.requestHash !== requestHash) throw new ConflictError('IDEMPOTENCY_KEY_REUSED', 'Khóa Idempotency-Key này đã dùng cho một yêu cầu khác.')
      return { document_id: documentId, version_id: earlier.versionId, version_no: earlier.versionNo, action: earlier.action, effective_from: earlier.at.toISOString(), replayed: true }
    }

    if (action === 'PUBLISH' && input.versionId) {
      const version = await this.versionOf(actor, documentId, input.versionId)
      const problem = publishProblem(version, actor.userId, document.classification)
      if (problem === 'NOT_APPROVED') throw new ConflictError('VERSION_NOT_APPROVED', 'Chỉ phiên bản đã được duyệt mới được công bố.')
      if (problem === 'SELF_PUBLISH') throw new ForbiddenError('Người soạn không được tự công bố phiên bản của mình.', 'SELF_APPROVAL_FORBIDDEN')
      if (problem === 'NOT_PUBLISHABLE') throw new ForbiddenError('Tài liệu Tối mật không được công bố.', 'SECRET_NOT_PUBLISHABLE')
      // The upload policy of this version may still be valid (900 s, from the application clock that stamped it, plus a margin): nothing is published while an overwrite is possible.
      const opensAt = new Date(version.createdAt.getTime() + (UPLOAD_SECONDS + WINDOW_MARGIN_SECONDS) * 1000)
      if (!version.adoptedFromKey && opensAt > this.now()) {
        throw new ConflictError('UPLOAD_WINDOW_OPEN', 'Chính sách tải lên của phiên bản này còn hiệu lực; hãy công bố sau thời điểm được nêu.', { opens_at: opensAt.toISOString() })
      }
      await this.assertIntact(version)
    }

    const outcome = await this.port.applyPublication({
      htxProfileId: actor.htxProfileId, documentId, action, versionId: input.versionId, expectedCurrentVersionId: input.expectedCurrentVersionId,
      actorId: actor.userId, note: input.note, idempotencyKey: input.idempotencyKey, requestHash,
    })
    if (outcome.decision === 'key_reused') throw new ConflictError('IDEMPOTENCY_KEY_REUSED', 'Khóa Idempotency-Key này đã dùng cho một yêu cầu khác.')
    if (outcome.decision === 'stale') {
      throw new ConflictError('STALE_EXPECTED_VERSION', 'Bản hiệu lực đã đổi; hãy tải lại rồi thử lại.', { current_version_id: outcome.currentVersionId })
    }
    return { document_id: outcome.documentId, version_id: outcome.versionId, version_no: outcome.versionNo, action: outcome.action, effective_from: outcome.at.toISOString(), replayed: outcome.decision === 'replay' }
  }

  /** Before the transaction, so no row lock is held during storage I/O: the object is the one that was scanned and hashed. */
  private async assertIntact(version: VersionRecord): Promise<void> {
    const object = await this.store.stat(version.storageKey)
    if (!object || object.etag !== version.etag) throw new ConflictError('OBJECT_CHANGED', 'Tệp trong kho không còn khớp với bản đã duyệt.')
    await this.assertClean(version)
    if (sha256Of(await this.store.download(version.storageKey)) !== version.sha256) throw new ConflictError('HASH_MISMATCH', 'Mã băm của tệp không khớp với bản đã duyệt.')
  }

  private async assertClean(version: VersionRecord): Promise<void> {
    if ((await this.store.scanStatus(version.storageKey)) !== 'clean') throw new ConflictError('SCAN_NOT_CLEAN', 'Tệp chưa được quét sạch.')
  }

  async history(actor: LifecycleActor, documentId: string) {
    this.assertStaff(actor)
    const document = await this.documentOf(actor, documentId)
    const [publications, versions] = await Promise.all([this.port.history(actor.htxProfileId, documentId), this.port.listVersions(actor.htxProfileId, documentId)])
    return {
      document_id: documentId,
      current_version_id: document.currentVersionId,
      publications: publications.map((row) => ({ action: row.action, version_id: row.versionId, previous_version_id: row.previousVersionId, actor_id: row.actorId, at: row.at.toISOString(), note: row.note })),
      versions: versions
        // Someone who cannot edit sees the effective version and their own drafts; the manager sees all.
        .filter((v) => actor.role === 'manager' || v.id === document.currentVersionId || v.createdById === actor.userId)
        .map((v) => ({ id: v.id, version_no: v.versionNo, review_state: v.reviewState, created_by_id: v.createdById, reviewed_by_id: v.reviewedById, sha256: v.sha256, size_bytes: v.sizeBytes, file_name: v.fileName })),
    }
  }

  // ---- reading -------------------------------------------------------------------------------------------------------

  /** The catalogue as the role sees it: a manager sees every document, an officer only what is not SECRET, published or their own draft. */
  async catalog(actor: LifecycleActor) {
    this.assertStaff(actor)
    const rows = await this.port.listCatalog(actor.htxProfileId)
    return rows.filter((row) => this.listedFor(row, actor)).map((row) => ({
      id: row.id, title: row.title, zone: row.zone, doc_kind: row.docKind, state: row.state, space_id: row.spaceId,
      classification: effectiveDocumentLevel({ managed: true, classification: row.classification }), ai_allowed: row.aiAllowed,
      current_version: row.current ? { id: row.current.versionId, version_no: row.current.versionNo, file_name: row.current.fileName, effective_from: row.current.publishedAt?.toISOString() ?? null } : null,
      latest_version: row.latest && (actor.role === 'manager' || row.latest.createdById === actor.userId)
        ? { id: row.latest.versionId, version_no: row.latest.versionNo, review_state: row.latest.reviewState } : null,
    }))
  }

  private listedFor(row: CatalogRow, actor: LifecycleActor): boolean {
    if (actor.role === 'manager') return true
    if (row.state === 'ARCHIVED' || !this.visibleTo(row.classification, actor)) return false
    // A withdrawn document stays findable, so that a new version can be added to it; it has no effective version to read.
    if (row.state === 'WITHDRAWN') return true
    return row.current !== null || row.latest?.createdById === actor.userId || row.createdById === actor.userId
  }

  /** A signed read URL for one version, after the role, the state, the scan verdict and the level have been checked. */
  async versionUrl(actor: LifecycleActor, documentId: string, versionId: string) {
    this.assertStaff(actor)
    const document = await this.documentOf(actor, documentId)
    const version = await this.versionOf(actor, documentId, versionId)
    const published = document.currentVersionId === version.id && document.state === 'ACTIVE'
    if (actor.role !== 'manager' && !published && version.createdById !== actor.userId) throw new NotFoundError('Không tìm thấy phiên bản')
    if (!canSignDocument(effectiveDocumentLevel({ managed: true, classification: document.classification }), actor.role === 'manager' ? 'manager' : 'member')) {
      throw new ForbiddenError('Bạn không có quyền đọc tài liệu ở mức này.')
    }
    await this.assertClean(version)
    await this.assertLive(document.id, version)
    return { url: await this.store.downloadUrl(version.storageKey, READ_SECONDS), expiresIn: READ_SECONDS }
  }

  /** A read needs the object that was hashed: if its etag is no longer the recorded one, the bytes changed after the upload window and nothing is served. */
  private async assertLive(documentId: string, version: VersionRecord): Promise<void> {
    const object = await this.store.stat(version.storageKey)
    if (!object || !version.etag || object.etag !== version.etag) {
      logger.warn('document version bytes changed', { document_id: documentId, version_no: version.versionNo })
      throw new ConflictError('VERSION_BYTES_CHANGED', 'Tệp trong kho không còn khớp với bản đã ghi; không thể đọc.')
    }
  }

  /** The public certificate route: a `_store/` key is served only as the effective, approved, scanned version of a PUBLIC document of the cooperative, with the bytes that were hashed. */
  async isServablePublicKey(htxCode: string, key: string): Promise<boolean> {
    const found = await this.port.findPublishedPublicVersion(htxCode, key)
    if (!found) return false
    const object = await this.store.stat(key)
    if (!object || !found.etag || object.etag !== found.etag) {
      logger.warn('document version bytes changed', { document_id: found.documentId, version_no: found.versionNo })
      return false
    }
    return (await this.store.scanStatus(key)) === 'clean'
  }
}
