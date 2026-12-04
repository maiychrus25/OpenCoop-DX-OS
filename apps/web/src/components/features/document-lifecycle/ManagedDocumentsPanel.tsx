// SPDX-FileCopyrightText: 2026 OpenTea Developers
// SPDX-License-Identifier: MIT

'use client'

import React, { useState } from 'react'
import { ChevronDown, ChevronUp, Plus } from 'lucide-react'
import { Button } from '@/components/ui'
import { DOCUMENT_LEVELS } from '@/domain/document/document-classification'
import styles from './DocumentLifecycle.module.css'
import { UploadDialog, WithdrawDialog } from './LifecycleDialogs'
import { lifecycleApi, type CatalogDocument, type DocumentHistory, type DocumentLevel, type HistoryVersion } from './lifecycle-api'
import { errorMessage, LEVEL_LABEL, REVIEW_LABEL, STATE_LABEL, ZONE_LABEL } from './lifecycle-copy'

export type Notify = (tone: 'ok' | 'error', text: string) => void

interface ManagedDocumentsPanelProps {
  role: 'manager' | 'officer'
  /** The signed-in person; the author of a version never reviews or publishes it. Null while the session is loading. */
  userId: string | null
  documents: CatalogDocument[]
  reload: () => Promise<void>
  notify: Notify
}

/** The managed documents the API returns for this role, with the actions the API will accept. Every refusal comes back as a message. */
export function ManagedDocumentsPanel({ role, userId, documents, reload, notify }: ManagedDocumentsPanelProps) {
  const isManager = role === 'manager'
  const [openId, setOpenId] = useState<string | null>(null)
  const [histories, setHistories] = useState<Record<string, DocumentHistory>>({})
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [levels, setLevels] = useState<Record<string, DocumentLevel>>({})
  const [reasons, setReasons] = useState<Record<string, string>>({})
  const [dialog, setDialog] = useState<{ kind: 'new' } | { kind: 'version'; document: CatalogDocument } | { kind: 'withdraw'; document: CatalogDocument } | null>(null)

  const loadHistory = async (documentId: string) => {
    const history = await lifecycleApi.history(documentId)
    setHistories((current) => ({ ...current, [documentId]: history }))
  }

  const toggle = async (documentId: string) => {
    if (openId === documentId) {
      setOpenId(null)
      return
    }
    setOpenId(documentId)
    if (!histories[documentId]) {
      try {
        await loadHistory(documentId)
      } catch (error) {
        notify('error', errorMessage(error))
      }
    }
  }

  /** One action: the notice says what happened, then the list and this document's versions are read again. */
  const act = async (key: string, documentId: string, task: () => Promise<unknown>, done: string) => {
    setBusyKey(key)
    try {
      await task()
      notify('ok', done)
    } catch (error) {
      notify('error', errorMessage(error))
    } finally {
      setBusyKey(null)
    }
    await reload()
    if (histories[documentId] || openId === documentId) await loadHistory(documentId).catch(() => undefined)
  }

  const finishDialog = (documentId: string, done: string) => {
    setDialog(null)
    notify('ok', done)
    void reload()
    void loadHistory(documentId).catch(() => undefined)
    setOpenId(documentId)
  }

  const renderVersion = (document: CatalogDocument, history: DocumentHistory, version: HistoryVersion) => {
    const mine = version.created_by_id === userId
    // Review and publish wait until the session says who is signed in: until then no one may be taken for the author.
    const canJudge = isManager && userId !== null
    const isCurrent = version.id === history.current_version_id
    const note = notes[document.id]?.trim() || null
    const key = (action: string) => `${action}:${version.id}`
    const busy = busyKey !== null
    return (
      <li key={version.id} className={styles.versionRow}>
        <div className={styles.versionText}>
          <strong>Bản {version.version_no}</strong> · {version.file_name}
          <div className={styles.muted}>
            {REVIEW_LABEL[version.review_state]}
            {isCurrent ? ' · đang công bố' : ''}
            {mine ? ' · do anh/chị soạn' : ''}
          </div>
        </div>
        <div className={styles.rowActions}>
          {mine && version.review_state === 'DRAFT' && !version.sha256 && (
            <Button variant="secondary" size="sm" isLoading={busyKey === key('complete')} disabled={busy} onClick={() => act(key('complete'), document.id, () => lifecycleApi.complete(document.id, version.id), `Đã hoàn tất tải lên bản ${version.version_no}.`)}>
              Hoàn tất tải lên
            </Button>
          )}
          {mine && version.review_state === 'DRAFT' && version.sha256 && (
            <Button size="sm" isLoading={busyKey === key('submit')} disabled={busy} onClick={() => act(key('submit'), document.id, () => lifecycleApi.submit(document.id, version.id), `Đã gửi bản ${version.version_no} để duyệt.`)}>
              Gửi duyệt
            </Button>
          )}
          {canJudge && !mine && version.review_state === 'SUBMITTED' && (
            <>
              <Button size="sm" isLoading={busyKey === key('approve')} disabled={busy} onClick={() => act(key('approve'), document.id, () => lifecycleApi.review(document.id, version.id, 'APPROVED', note), `Đã duyệt bản ${version.version_no}.`)}>
                Duyệt
              </Button>
              <Button variant="danger" size="sm" isLoading={busyKey === key('reject')} disabled={busy || !note} onClick={() => act(key('reject'), document.id, () => lifecycleApi.review(document.id, version.id, 'REJECTED', note), `Đã từ chối bản ${version.version_no}.`)}>
                Từ chối
              </Button>
            </>
          )}
          {canJudge && !mine && version.review_state === 'APPROVED' && !isCurrent && (
            <Button size="sm" isLoading={busyKey === key('publish')} disabled={busy} onClick={() => act(key('publish'), document.id, () => lifecycleApi.publish(document.id, version.id, history.current_version_id, note), `Đã công bố bản ${version.version_no}.`)}>
              Công bố bản này
            </Button>
          )}
        </div>
      </li>
    )
  }

  const renderDocument = (document: CatalogDocument) => {
    const open = openId === document.id
    const history = histories[document.id]
    const level = levels[document.id] ?? document.classification
    const note = notes[document.id] ?? ''
    const latest = document.latest_version
    return (
      <li key={document.id} className={styles.card}>
        <div className={styles.cardHead}>
          <div className={styles.cardTitle}>
            <strong>{document.title}</strong>
            <span className={styles.muted}>{ZONE_LABEL[document.zone as keyof typeof ZONE_LABEL] ?? document.zone}</span>
          </div>
          <div className={styles.badges}>
            <span className={styles.badge} data-level={document.classification}>{LEVEL_LABEL[document.classification]}</span>
            <span className={styles.badge} data-state={document.state}>{STATE_LABEL[document.state]}</span>
          </div>
        </div>
        <p className={styles.cardLine}>
          {document.current_version
            ? `Bản đang công bố: bản ${document.current_version.version_no} · ${document.current_version.file_name}`
            : 'Chưa có bản đang công bố.'}
        </p>
        {latest && latest.review_state !== 'APPROVED' && (
          <p className={styles.cardLine} data-testid={`latest-${document.id}`}>
            {latest.review_state === 'SUBMITTED'
              ? `Bản ${latest.version_no} đang chờ duyệt.`
              : `Bản ${latest.version_no}: ${REVIEW_LABEL[latest.review_state].toLowerCase()}.`}
          </p>
        )}
        <Button variant="text" size="sm" aria-expanded={open} aria-controls={`doc-detail-${document.id}`} onClick={() => void toggle(document.id)}>
          {open ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
          {open ? 'Đóng chi tiết' : 'Chi tiết và thao tác'}
        </Button>
        {open && (
          <div id={`doc-detail-${document.id}`} className={styles.detail}>
            {!history ? <p className={styles.muted}>Đang tải lịch sử…</p> : (
              <>
                {history.versions.length === 0 && <p className={styles.muted}>Chưa có phiên bản nào mà anh/chị được xem.</p>}
                <ul className={styles.versionList}>{history.versions.map((version) => renderVersion(document, history, version))}</ul>
              </>
            )}
            <div className={styles.rowActions}>
              {document.state !== 'ARCHIVED' && (
                <Button variant="secondary" size="sm" disabled={busyKey !== null} onClick={() => setDialog({ kind: 'version', document })}>
                  Tải bản mới lên
                </Button>
              )}
              {isManager && document.state === 'ACTIVE' && document.current_version && (
                <Button variant="danger" size="sm" disabled={busyKey !== null} onClick={() => setDialog({ kind: 'withdraw', document })}>
                  Rút khỏi công bố
                </Button>
              )}
            </div>
            {isManager && (
              <form
                className={styles.levelForm}
                aria-label={`Mức của ${document.title}`}
                onSubmit={(event) => {
                  event.preventDefault()
                  void act(`classify:${document.id}`, document.id, () => lifecycleApi.classify(document.id, level, reasons[document.id]?.trim() || null), `Đã lưu mức ${LEVEL_LABEL[level]}.`)
                }}
              >
                <label className={styles.field}>
                  <span>Mức phân loại</span>
                  <select value={level} onChange={(e) => setLevels((current) => ({ ...current, [document.id]: e.target.value as DocumentLevel }))} disabled={busyKey !== null}>
                    {DOCUMENT_LEVELS.map((item) => <option key={item} value={item}>{LEVEL_LABEL[item]}</option>)}
                  </select>
                </label>
                <label className={styles.field}>
                  <span>Lý do (cần khi hạ mức)</span>
                  <input value={reasons[document.id] ?? ''} maxLength={500} onChange={(e) => setReasons((current) => ({ ...current, [document.id]: e.target.value }))} disabled={busyKey !== null} />
                </label>
                <Button type="submit" variant="secondary" size="sm" disabled={busyKey !== null || level === document.classification}>Lưu mức</Button>
              </form>
            )}
            {isManager && (
              <label className={styles.field}>
                <span>Ghi chú cho duyệt, công bố hoặc từ chối</span>
                <input value={note} maxLength={1000} onChange={(e) => setNotes((current) => ({ ...current, [document.id]: e.target.value }))} disabled={busyKey !== null} />
              </label>
            )}
          </div>
        )}
      </li>
    )
  }

  return (
    <section aria-labelledby="managed-documents-heading" className={styles.panel}>
      <div className={styles.panelHead}>
        <h3 id="managed-documents-heading">Tài liệu quản lý</h3>
        <Button size="sm" onClick={() => setDialog({ kind: 'new' })} disabled={busyKey !== null}>
          <Plus size={16} aria-hidden="true" />
          Tạo tài liệu mới
        </Button>
      </div>
      {documents.length === 0 ? (
        <p className={styles.empty}>Chưa có tài liệu quản lý. Nhận nuôi một tệp phẳng hoặc tạo tài liệu mới.</p>
      ) : (
        <ul className={styles.cardList}>{documents.map(renderDocument)}</ul>
      )}
      {dialog?.kind === 'new' && (
        <UploadDialog onClose={() => setDialog(null)} onDone={(documentId) => finishDialog(documentId, 'Đã tạo tài liệu với bản nháp 1. Gửi duyệt khi sẵn sàng.')} />
      )}
      {dialog?.kind === 'version' && (
        <UploadDialog document={dialog.document} onClose={() => setDialog(null)} onDone={(documentId) => finishDialog(documentId, 'Đã tạo bản nháp mới. Gửi duyệt khi sẵn sàng.')} />
      )}
      {dialog?.kind === 'withdraw' && (
        <WithdrawDialog
          document={dialog.document}
          note={notes[dialog.document.id]?.trim() ?? ''}
          busy={busyKey === `withdraw:${dialog.document.id}`}
          onClose={() => setDialog(null)}
          onConfirm={() => {
            const target = dialog.document
            setDialog(null)
            void act(`withdraw:${target.id}`, target.id, () => lifecycleApi.withdraw(target.id, target.current_version!.id, notes[target.id]?.trim() || null), `Đã rút ${target.title} khỏi công bố.`)
          }}
        />
      )}
    </section>
  )
}
