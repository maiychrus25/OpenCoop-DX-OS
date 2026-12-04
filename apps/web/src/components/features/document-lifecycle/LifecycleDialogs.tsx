// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useRef, useState } from 'react'
import { Button } from '@/components/ui'
import { Modal } from '@/components/ui/Modal/Modal'
import styles from './DocumentLifecycle.module.css'
import { lifecycleApi, LifecycleError, uploadToStorage, type CatalogDocument, type DocumentZone, type SpaceRow } from './lifecycle-api'
import { errorMessage, STORE_REFUSED, ZONE_LABEL } from './lifecycle-copy'

const FILE_NAME_MAX = 255
const ZONES: DocumentZone[] = ['PROJECTS', 'AREAS', 'RESOURCES']
/** Complete answers that no retry of the complete call can fix (completeVersion: the object is missing, or too large). */
const NEVER_COMPLETES = ['UPLOAD_MISSING', 'FILE_TOO_LARGE']
const DRAFT_LEFT = 'Bản nháp đã tạo nhưng tệp chưa lên kho; bản nháp trống vẫn nằm trong lịch sử, để yên hoặc tải tệp khác lên để tạo bản mới.'

interface UploadDialogProps {
  /** Given: a new version of this document. Absent: a new document (title and zone are asked, or fixed by `space`). */
  document?: CatalogDocument
  /** Given: the new document goes into this space; its zone is the space's zone. */
  space?: SpaceRow
  /** `changed` is true when this dialog created a document or a version before it was closed. */
  onClose: (changed: boolean) => void
  /** Called once the draft is stored and complete; the caller says so and reloads. */
  onDone: (documentId: string) => void
}

/**
 * Creates a document if needed, then a draft version, uploads the file under the signed policy and completes it. Submitting for review is
 * a separate action. The created document id is kept, so a retry continues the same document and never creates a second one.
 */
export function UploadDialog({ document, space, onClose, onDone }: UploadDialogProps) {
  const [title, setTitle] = useState('')
  const [zone, setZone] = useState<DocumentZone>('AREAS')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const createdIdRef = useRef<string | null>(null)
  // A document or a version was created here: a cancel then tells the caller that something changed (R3).
  const sentRef = useRef(false)
  // The file is in the store but its complete call failed: the retry completes this version only (R1).
  const storedRef = useRef<{ documentId: string; versionId: string } | null>(null)
  const [completeOnly, setCompleteOnly] = useState(false)
  const heading = document ? `Tải bản mới lên: ${document.title}` : space ? `Tạo tài liệu trong ${space.name}` : 'Tạo tài liệu mới'
  const effectiveZone = space ? space.zone : zone

  // A complete answer that no retry can fix ends the retry state: the next press runs the normal flow with a new version.
  const leaveCompleteOnly = (err: unknown) => {
    storedRef.current = null
    setCompleteOnly(false)
    setError(`${errorMessage(err)} ${DRAFT_LEFT}`)
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!file) return
    if (file.name.length > FILE_NAME_MAX) {
      setError(`Tên tệp dài quá ${FILE_NAME_MAX} ký tự. Hãy đổi tên tệp rồi thử lại.`)
      return
    }
    setBusy(true)
    setError(null)
    const stored = storedRef.current
    if (stored) {
      // Only the complete call again: no create, no new version, no upload. A repeated complete that says it is already done is done.
      try {
        try {
          await lifecycleApi.complete(stored.documentId, stored.versionId)
        } catch (err) {
          if (!(err instanceof LifecycleError && err.code === 'ALREADY_COMPLETED')) throw err
        }
        storedRef.current = null
        setCompleteOnly(false)
        onDone(stored.documentId)
      } catch (err) {
        if (err instanceof LifecycleError && NEVER_COMPLETES.includes(err.code)) leaveCompleteOnly(err)
        else setError(`${errorMessage(err)} Tệp đã lên kho nhưng chưa hoàn tất; bấm lại để hoàn tất.`)
      } finally {
        setBusy(false)
      }
      return
    }
    let stage: 'create' | 'version' | 'upload' | 'complete' = 'create'
    let documentId = ''
    try {
      if (!document && !createdIdRef.current) {
        const spaceFields = space ? { space_id: space.id } : {}
        createdIdRef.current = (await lifecycleApi.createDocument({ title: title.trim(), zone: effectiveZone, ...spaceFields })).id
        sentRef.current = true
      }
      documentId = document?.id ?? createdIdRef.current!
      stage = 'version'
      const grant = await lifecycleApi.startVersion(documentId, { fileName: file.name, contentType: file.type || 'application/octet-stream' })
      sentRef.current = true
      stage = 'upload'
      await uploadToStorage(grant, file)
      stage = 'complete'
      storedRef.current = { documentId, versionId: grant.version_id }
      await lifecycleApi.complete(documentId, grant.version_id)
      storedRef.current = null
      onDone(documentId)
    } catch (err) {
      // The text follows the stage that failed: only an earlier failure leaves no draft at all.
      if (stage === 'create') setError(errorMessage(err))
      else if (stage === 'version') {
        setError(!document
          ? `${errorMessage(err)} Đã tạo tài liệu nhưng chưa có bản nháp. Bấm Tạo bản nháp để thử lại.`
          : `${errorMessage(err)} Tài liệu vẫn ở trạng thái cũ; thử lại.`)
      } else if (stage === 'upload') {
        // Only a 4xx answer is the store refusing the file; anything else (5xx, no answer) keeps the generic text (R4).
        const refused = err instanceof LifecycleError && err.status >= 400 && err.status <= 499
        setError(`${refused ? STORE_REFUSED : errorMessage(err)} ${DRAFT_LEFT}`)
      } else if (err instanceof LifecycleError && NEVER_COMPLETES.includes(err.code)) {
        leaveCompleteOnly(err)
      } else {
        setCompleteOnly(true)
        setError(`${errorMessage(err)} Tệp đã lên kho nhưng chưa hoàn tất; bấm lại để hoàn tất.`)
      }
    } finally {
      setBusy(false)
    }
  }

  const createdAlready = createdIdRef.current !== null

  return (
    <Modal isOpen onClose={() => !busy && onClose(sentRef.current)} title={heading}>
      <form onSubmit={submit} className={styles.dialogForm}>
        {!document && (
          <>
            <label className={styles.field}>
              <span>Tên tài liệu</span>
              <input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} disabled={busy || createdAlready} />
            </label>
            {space ? (
              <p className={styles.muted}>Ngăn: {ZONE_LABEL[space.zone]} (theo không gian)</p>
            ) : (
              <label className={styles.field}>
                <span>Ngăn</span>
                <select value={zone} onChange={(e) => setZone(e.target.value as DocumentZone)} disabled={busy || createdAlready}>
                  {ZONES.map((z) => <option key={z} value={z}>{ZONE_LABEL[z]}</option>)}
                </select>
              </label>
            )}
          </>
        )}
        <label className={styles.field}>
          <span>Tệp (tối đa {FILE_NAME_MAX} ký tự tên)</span>
          <input
            type="file"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null)
              // A different file starts the normal flow again: the stored version is not completed with it (R1).
              storedRef.current = null
              setCompleteOnly(false)
            }}
            disabled={busy}
          />
        </label>
        {error && <p role="alert" className={styles.error}>{error}</p>}
        <div className={styles.dialogActions}>
          <Button variant="secondary" type="button" onClick={() => onClose(sentRef.current)} disabled={busy}>Hủy</Button>
          <Button type="submit" disabled={!file || (!document && !title.trim())} isLoading={busy}>{completeOnly ? 'Hoàn tất tải lên' : 'Tạo bản nháp'}</Button>
        </div>
      </form>
    </Modal>
  )
}

interface WithdrawDialogProps {
  document: CatalogDocument
  busy: boolean
  onClose: () => void
  onConfirm: () => void
}

/** Says what readers lose before the withdrawal is sent. */
export function WithdrawDialog({ document, busy, onClose, onConfirm }: WithdrawDialogProps) {
  return (
    <Modal isOpen onClose={() => !busy && onClose()} title={`Rút khỏi công bố: ${document.title}`}>
      <div className={styles.dialogForm}>
        <p>
          Sau khi rút, cán bộ và trợ lý không còn đọc được bản {document.current_version?.version_no ?? ''} đang công bố.
          Tài liệu vẫn giữ mọi phiên bản và có thể công bố lại bằng một lần công bố khác.
        </p>
        {document.classification === 'PUBLIC' && (
          <p>Tài liệu này là Công khai: trang chứng nhận công khai của lô cũng sẽ không còn hiển thị tệp này.</p>
        )}
        <div className={styles.dialogActions}>
          <Button variant="secondary" type="button" onClick={onClose} disabled={busy}>Hủy</Button>
          <Button variant="danger" type="button" onClick={onConfirm} isLoading={busy}>Rút khỏi công bố</Button>
        </div>
      </div>
    </Modal>
  )
}

interface CreateSpaceDialogProps {
  onClose: () => void
  onDone: () => void
  notify: (tone: 'ok' | 'error', text: string) => void
}

/** Manager only. A project needs a due date (DUE_DATE_REQUIRED); an area does not. */
export function CreateSpaceDialog({ onClose, onDone, notify }: CreateSpaceDialogProps) {
  const [zone, setZone] = useState<'PROJECTS' | 'AREAS'>('PROJECTS')
  const [name, setName] = useState('')
  const [dueOn, setDueOn] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await lifecycleApi.createSpace({ zone, name: name.trim(), ...(zone === 'PROJECTS' && dueOn ? { due_on: dueOn } : {}) })
      notify('ok', `Đã tạo ${zone === 'PROJECTS' ? 'dự án' : 'khu vực'} "${name.trim()}".`)
      onDone()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal isOpen onClose={() => !busy && onClose()} title="Tạo không gian">
      <form onSubmit={submit} className={styles.dialogForm}>
        <label className={styles.field}>
          <span>Loại</span>
          <select value={zone} onChange={(e) => setZone(e.target.value as 'PROJECTS' | 'AREAS')} disabled={busy}>
            <option value="PROJECTS">Dự án (có hạn, đóng được)</option>
            <option value="AREAS">Khu vực (lâu dài)</option>
          </select>
        </label>
        <label className={styles.field}>
          <span>Tên</span>
          <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} disabled={busy} />
        </label>
        {zone === 'PROJECTS' && (
          <label className={styles.field}>
            <span>Hạn</span>
            <input type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} required disabled={busy} />
          </label>
        )}
        {error && <p role="alert" className={styles.error}>{error}</p>}
        <div className={styles.dialogActions}>
          <Button variant="secondary" type="button" onClick={onClose} disabled={busy}>Hủy</Button>
          <Button type="submit" disabled={!name.trim() || (zone === 'PROJECTS' && !dueOn)} isLoading={busy}>Tạo không gian</Button>
        </div>
      </form>
    </Modal>
  )
}

interface CloseSpaceDialogProps {
  space: SpaceRow
  /** The open documents of the space (every one needs a decision). */
  documents: CatalogDocument[]
  onClose: () => void
  onDone: () => void
  /** Reads the documents again, so one created meanwhile can be decided here. Resolves to whether the catalogue was read (it never rejects). */
  onRefresh: () => Promise<boolean>
  notify: (tone: 'ok' | 'error', text: string) => void
}

/** Manager only. One decision per open document, as the route requires. Closing archives every document; the decision only adds an audit event. */
export function CloseSpaceDialog({ space, documents, onClose, onDone, onRefresh, notify }: CloseSpaceDialogProps) {
  const [decisions, setDecisions] = useState<Record<string, 'ARCHIVE' | 'DISCARD_REQUEST' | ''>>({})
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const complete = documents.every((document) => decisions[document.id])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const list = documents.map((document) => ({ document_id: document.id, decision: decisions[document.id] as 'ARCHIVE' | 'DISCARD_REQUEST' }))
      await lifecycleApi.closeSpace(space.id, list, note.trim() || null)
      notify('ok', `Đã đóng không gian "${space.name}".`)
      onDone()
    } catch (err) {
      if (err instanceof LifecycleError && err.code === 'DECISION_MISSING' && Array.isArray(err.details.missing)) {
        const names = (err.details.missing as string[]).map((id) => documents.find((d) => d.id === id)?.title ?? 'tài liệu mới')
        const reloaded = await onRefresh()
        setError(`Còn thiếu quyết định cho: ${names.join(', ')}. ${reloaded
          ? 'Danh sách đã được tải lại; hãy chọn quyết định cho tài liệu mới.'
          : 'Chưa tải lại được danh sách; đóng rồi mở lại hộp thoại.'}`)
      } else {
        setError(errorMessage(err))
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal isOpen onClose={() => !busy && onClose()} title={`Đóng dự án: ${space.name}`}>
      <form onSubmit={submit} className={styles.dialogForm}>
        <p>
          Đóng dự án sẽ lưu trữ mọi tài liệu trong dự án, kể cả tài liệu chọn Yêu cầu hủy (lựa chọn đó chỉ ghi thêm một yêu cầu vào nhật ký kiểm toán, chưa xoá gì).
          Tài liệu đã lưu trữ: cán bộ không còn thấy, trợ lý và trang chứng nhận không còn đọc; quản lý vẫn đọc được.
          Sau khi đóng, không thêm được tài liệu hay bản mới vào dự án này.
        </p>
        {documents.length === 0 && <p className={styles.muted}>Dự án này chưa có tài liệu nào cần quyết định.</p>}
        {documents.map((document) => (
          <label key={document.id} className={styles.field}>
            <span>{document.title}</span>
            <select value={decisions[document.id] ?? ''} onChange={(e) => setDecisions((current) => ({ ...current, [document.id]: e.target.value as 'ARCHIVE' | 'DISCARD_REQUEST' | '' }))} disabled={busy} required>
              <option value="" disabled>Chọn quyết định</option>
              <option value="ARCHIVE">Lưu trữ (cán bộ và trợ lý không còn đọc)</option>
              <option value="DISCARD_REQUEST">Yêu cầu hủy (vẫn lưu trữ; chỉ ghi thêm một yêu cầu vào nhật ký)</option>
            </select>
          </label>
        ))}
        <label className={styles.field}>
          <span>Ghi chú</span>
          <input value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} disabled={busy} />
        </label>
        {error && <p role="alert" className={styles.error}>{error}</p>}
        <div className={styles.dialogActions}>
          <Button variant="secondary" type="button" onClick={onClose} disabled={busy}>Hủy</Button>
          <Button type="submit" variant="danger" disabled={!complete} isLoading={busy}>Đóng dự án</Button>
        </div>
      </form>
    </Modal>
  )
}

interface AdoptArchiveDialogProps {
  fileName: string
  busy: boolean
  onClose: () => void
  onConfirm: () => void
}

/** A file under Archives becomes an archived document: it is kept, and it cannot be published. */
export function AdoptArchiveDialog({ fileName, busy, onClose, onConfirm }: AdoptArchiveDialogProps) {
  return (
    <Modal isOpen onClose={() => !busy && onClose()} title={`Nhận nuôi tệp lưu trữ: ${fileName}`}>
      <div className={styles.dialogForm}>
        <p>Tệp này nằm trong Archives. Khi nhận nuôi, tài liệu sẽ được lưu trữ và không thể công bố.</p>
        <div className={styles.dialogActions}>
          <Button variant="secondary" type="button" onClick={onClose} disabled={busy}>Hủy</Button>
          <Button type="button" onClick={onConfirm} isLoading={busy}>Nhận nuôi và lưu trữ</Button>
        </div>
      </div>
    </Modal>
  )
}
