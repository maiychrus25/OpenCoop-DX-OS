// SPDX-FileCopyrightText: 2026 OpenTea Developers
// SPDX-License-Identifier: MIT

'use client'

import React, { useState } from 'react'
import { Button } from '@/components/ui'
import { Modal } from '@/components/ui/Modal/Modal'
import styles from './DocumentLifecycle.module.css'
import { lifecycleApi, uploadToStorage, type CatalogDocument, type DocumentZone } from './lifecycle-api'
import { errorMessage, ZONE_LABEL } from './lifecycle-copy'

const ZONES: DocumentZone[] = ['PROJECTS', 'AREAS', 'RESOURCES']

interface UploadDialogProps {
  /** Given: a new version of this document. Absent: a new document (title and zone are asked). */
  document?: CatalogDocument
  onClose: () => void
  /** Called once the draft is stored and complete; the caller says so and reloads. */
  onDone: (documentId: string) => void
}

/** Creates a document if needed, then a draft version, uploads the file under the signed policy and completes it. Submitting for review is a separate action. */
export function UploadDialog({ document, onClose, onDone }: UploadDialogProps) {
  const [title, setTitle] = useState('')
  const [zone, setZone] = useState<DocumentZone>('AREAS')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const heading = document ? `Tải bản mới lên: ${document.title}` : 'Tạo tài liệu mới'

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!file) return
    setBusy(true)
    setError(null)
    let documentId = document?.id ?? null
    let stage: 'create' | 'version' | 'upload' | 'complete' = 'create'
    try {
      if (!documentId) documentId = (await lifecycleApi.createDocument({ title: title.trim(), zone })).id
      stage = 'version'
      const grant = await lifecycleApi.startVersion(documentId, { fileName: file.name, contentType: file.type || 'application/octet-stream' })
      stage = 'upload'
      await uploadToStorage(grant, file)
      stage = 'complete'
      await lifecycleApi.complete(documentId, grant.version_id)
      onDone(documentId)
    } catch (err) {
      const message = errorMessage(err)
      if (stage === 'create') setError(message)
      else if (stage === 'version') setError(`${message} Tài liệu vẫn ở trạng thái cũ; thử lại.`)
      else setError(`${message} Bản nháp chưa hoàn tất; tải lại tệp để tạo bản mới.`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal isOpen onClose={() => !busy && onClose()} title={heading}>
      <form onSubmit={submit} className={styles.dialogForm}>
        {!document && (
          <>
            <label className={styles.field}>
              <span>Tên tài liệu</span>
              <input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} disabled={busy} />
            </label>
            <label className={styles.field}>
              <span>Ngăn</span>
              <select value={zone} onChange={(e) => setZone(e.target.value as DocumentZone)} disabled={busy}>
                {ZONES.map((z) => <option key={z} value={z}>{ZONE_LABEL[z]}</option>)}
              </select>
            </label>
          </>
        )}
        <label className={styles.field}>
          <span>Tệp</span>
          <input type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} disabled={busy} />
        </label>
        {error && <p role="alert" className={styles.error}>{error}</p>}
        <div className={styles.dialogActions}>
          <Button variant="secondary" type="button" onClick={onClose} disabled={busy}>Hủy</Button>
          <Button type="submit" disabled={!file || (!document && !title.trim())} isLoading={busy}>Tạo bản nháp</Button>
        </div>
      </form>
    </Modal>
  )
}

interface WithdrawDialogProps {
  document: CatalogDocument
  note: string
  onClose: () => void
  onConfirm: () => void
  busy: boolean
}

/** Says what readers lose before the withdrawal is sent. */
export function WithdrawDialog({ document, note, onClose, onConfirm, busy }: WithdrawDialogProps) {
  return (
    <Modal isOpen onClose={() => !busy && onClose()} title={`Rút khỏi công bố: ${document.title}`}>
      <div className={styles.dialogForm}>
        <p>
          Sau khi rút, cán bộ và trợ lý không còn đọc được bản {document.current_version?.version_no ?? ''} đang công bố.
          Tài liệu vẫn giữ mọi phiên bản và có thể công bố lại bằng một lần công bố khác.
        </p>
        {note && <p className={styles.muted}>Ghi chú: {note}</p>}
        <div className={styles.dialogActions}>
          <Button variant="secondary" type="button" onClick={onClose} disabled={busy}>Hủy</Button>
          <Button variant="danger" type="button" onClick={onConfirm} isLoading={busy}>Rút khỏi công bố</Button>
        </div>
      </div>
    </Modal>
  )
}
