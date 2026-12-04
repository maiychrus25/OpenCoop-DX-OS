// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Plus } from 'lucide-react'
import { Button } from '@/components/ui'
import { DOCUMENT_LEVELS } from '@/domain/document/document-classification'
import { isLowerLevel } from '@/domain/document/effective-level'
import styles from './DocumentLifecycle.module.css'
import { CloseSpaceDialog, CreateSpaceDialog, UploadDialog, WithdrawDialog } from './LifecycleDialogs'
import { lifecycleApi, type CatalogDocument, type DocumentHistory, type DocumentLevel, type HistoryVersion, type SpaceRow } from './lifecycle-api'
import { AUTHOR_LEVEL_NOTE, documentStateText, errorMessage, LEVEL_LABEL, REVIEW_LABEL, SECRET_RAISE_NOTE, SELF_APPROVAL, ZONE_LABEL } from './lifecycle-copy'

export type Notify = (tone: 'ok' | 'error', text: string) => void

interface ManagedDocumentsPanelProps {
  role: 'manager' | 'officer'
  /** The signed-in person; the author of a version never reviews or publishes it. Null while the session is loading. */
  userId: string | null
  documents: CatalogDocument[]
  spaces: SpaceRow[]
  /** Reads the catalogue and the spaces again. Resolves to whether the catalogue was read (it never rejects). */
  reload: () => Promise<boolean>
  /** The spaces could not be read: the documents are shown without their spaces, with the screen's message. */
  spacesFailed: boolean
  notify: Notify
}

type Dialog =
  | { kind: 'new'; space?: SpaceRow }
  | { kind: 'version'; document: CatalogDocument }
  | { kind: 'withdraw'; document: CatalogDocument }
  | { kind: 'createSpace' }
  | { kind: 'closeSpace'; space: SpaceRow }
  | null

/** The managed documents the API returns for this role, grouped under their spaces, with the actions the API will accept. */
export function ManagedDocumentsPanel({ role, userId, documents, spaces, reload, spacesFailed, notify }: ManagedDocumentsPanelProps) {
  const isManager = role === 'manager'
  const [openId, setOpenId] = useState<string | null>(null)
  const [histories, setHistories] = useState<Record<string, DocumentHistory>>({})
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [levels, setLevels] = useState<Record<string, DocumentLevel>>({})
  const [reasons, setReasons] = useState<Record<string, string>>({})
  const [dialog, setDialog] = useState<Dialog>(null)
  // One Idempotency-Key per intent, kept until the action succeeds: a retry after a failure is the same request.
  const keysRef = useRef<Record<string, string>>({})
  const keyFor = (intent: string) => (keysRef.current[intent] ??= crypto.randomUUID())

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

  /**
   * One action: the outcome is said where the person is (the notify callback), the notes and reasons of the document are cleared on success,
   * then the list and this document's versions are read again.
   */
  const act = async (key: string, documentId: string, task: () => Promise<unknown>, done: string, failureOf: (error: unknown) => string = errorMessage, onSuccess?: () => void) => {
    setBusyKey(key)
    try {
      await task()
      notify('ok', done)
      setNotes((current) => ({ ...current, [documentId]: '' }))
      setReasons((current) => ({ ...current, [documentId]: '' }))
      onSuccess?.()
    } catch (error) {
      notify('error', failureOf(error))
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

  // Closing an upload dialog reads again only what it changed (R3): nothing when it created nothing; for a new version, that document's history too.
  const closeUpload = (changed: boolean) => {
    const versionOf = dialog?.kind === 'version' ? dialog.document.id : null
    setDialog(null)
    if (!changed) return
    void reload()
    if (versionOf) void loadHistory(versionOf).catch(() => undefined)
  }

  const openVersion = async (documentId: string, version: HistoryVersion) => {
    try {
      const { url } = await lifecycleApi.versionUrl(documentId, version.id)
      window.open(url, '_blank', 'noopener')
    } catch (error) {
      notify('error', errorMessage(error))
    }
  }

  const renderVersion = (document: CatalogDocument, history: DocumentHistory, version: HistoryVersion) => {
    const mine = version.created_by_id === userId
    const isCurrent = version.id === history.current_version_id
    // Review and publish wait until the session says who is signed in: until then no one may be taken for the author.
    const canJudge = isManager && userId !== null && !mine
    const archived = document.state === 'ARCHIVED'
    const note = notes[document.id]?.trim() || null
    const key = (action: string) => `${action}:${version.id}`
    const busy = busyKey !== null
    return (
      <li key={version.id} className={styles.versionRow}>
        <div className={styles.versionText}>
          <strong>Bản {version.version_no}</strong> · {version.file_name}
          <div className={styles.muted}>
            {REVIEW_LABEL[version.review_state]}
            {isCurrent && !archived ? ' · đang công bố' : ''}
            {mine ? ' · do anh/chị soạn' : ''}
          </div>
        </div>
        <div className={styles.rowActions}>
          {/* Only a version whose file arrived (it has a hash) has a file to open. */}
          {version.sha256 && (
            <Button variant="secondary" size="sm" disabled={busy} onClick={() => void openVersion(document.id, version)}>
              Mở
            </Button>
          )}
          {mine && version.review_state === 'DRAFT' && !version.sha256 && (
            <Button variant="secondary" size="sm" isLoading={busyKey === key('complete')} disabled={busy} onClick={() => act(key('complete'), document.id, () => lifecycleApi.complete(document.id, version.id), `Đã hoàn tất tải lên bản ${version.version_no}.`)}>
              Hoàn tất tải lên
            </Button>
          )}
          {mine && version.review_state === 'DRAFT' && version.sha256 && !archived && (
            <Button size="sm" isLoading={busyKey === key('submit')} disabled={busy} onClick={() => act(key('submit'), document.id, () => lifecycleApi.submit(document.id, version.id), `Đã gửi bản ${version.version_no} để duyệt.`)}>
              Gửi duyệt
            </Button>
          )}
          {canJudge && !archived && version.review_state === 'SUBMITTED' && (
            <>
              <Button size="sm" isLoading={busyKey === key('approve')} disabled={busy} onClick={() => act(key('approve'), document.id, () => lifecycleApi.review(document.id, version.id, 'APPROVED', note), `Đã duyệt bản ${version.version_no}.`, (e) => errorMessage(e, SELF_APPROVAL.review))}>
                Duyệt
              </Button>
              <Button variant="danger" size="sm" isLoading={busyKey === key('reject')} disabled={busy || !note} onClick={() => act(key('reject'), document.id, () => lifecycleApi.review(document.id, version.id, 'REJECTED', note), `Đã từ chối bản ${version.version_no}.`, (e) => errorMessage(e, SELF_APPROVAL.review))}>
                Từ chối
              </Button>
            </>
          )}
          {canJudge && !archived && document.classification !== 'SECRET' && version.review_state === 'APPROVED' && !isCurrent && (
            <Button size="sm" isLoading={busyKey === key('publish')} disabled={busy} onClick={() => act(key('publish'), document.id, () => lifecycleApi.publish(document.id, version.id, history.current_version_id, note, keyFor(`publish:${version.id}:${history.current_version_id ?? ''}`)), `Đã công bố bản ${version.version_no}.`, (e) => errorMessage(e, SELF_APPROVAL.publish), () => delete keysRef.current[`publish:${version.id}:${history.current_version_id ?? ''}`])}>
              Công bố bản này
            </Button>
          )}
        </div>
      </li>
    )
  }

  const renderLevelForm = (document: CatalogDocument, history: DocumentHistory | undefined) => {
    const level = levels[document.id] ?? document.classification
    const authored = history?.versions.some((version) => version.created_by_id === userId) ?? false
    // Until the history is read, nobody is known not to be the author: the lower levels stay disabled.
    const lowerLocked = history === undefined || authored
    const raisingToSecret = document.current_version !== null && level === 'SECRET' && document.classification !== 'SECRET'
    return (
      <form
        className={styles.levelForm}
        aria-label={`Mức của ${document.title}`}
        onSubmit={(event) => {
          event.preventDefault()
          void act(`classify:${document.id}`, document.id, () => lifecycleApi.classify(document.id, level, reasons[document.id]?.trim() || null), `Đã lưu mức ${LEVEL_LABEL[level]}.`, (e) => errorMessage(e, SELF_APPROVAL.level))
        }}
      >
        <label className={styles.field}>
          <span>Mức phân loại</span>
          <select value={level} onChange={(e) => setLevels((current) => ({ ...current, [document.id]: e.target.value as DocumentLevel }))} disabled={busyKey !== null}>
            {DOCUMENT_LEVELS.map((item) => (
              <option key={item} value={item} disabled={lowerLocked && isLowerLevel(item, document.classification)}>{LEVEL_LABEL[item]}</option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          <span>Lý do (cần khi hạ mức)</span>
          <input value={reasons[document.id] ?? ''} maxLength={500} onChange={(e) => setReasons((current) => ({ ...current, [document.id]: e.target.value }))} disabled={busyKey !== null} />
        </label>
        <Button type="submit" variant="secondary" size="sm" disabled={busyKey !== null || level === document.classification}>Lưu mức</Button>
        {authored && <p className={styles.muted}>{AUTHOR_LEVEL_NOTE}</p>}
        {raisingToSecret && <p className={styles.muted}>{SECRET_RAISE_NOTE}</p>}
      </form>
    )
  }

  const renderDocument = (document: CatalogDocument) => {
    const open = openId === document.id
    const history = histories[document.id]
    const latest = document.latest_version
    const archived = document.state === 'ARCHIVED'
    const latestAwaitsPublish = !archived && latest?.review_state === 'APPROVED' && latest.id !== document.current_version?.id
    return (
      <li key={document.id} className={styles.card}>
        <div className={styles.cardHead}>
          <div className={styles.cardTitle}>
            <strong>{document.title}</strong>
            <span className={styles.muted}>{ZONE_LABEL[document.zone as keyof typeof ZONE_LABEL] ?? document.zone}</span>
          </div>
          <div className={styles.badges}>
            <span className={styles.badge} data-level={document.classification}>{LEVEL_LABEL[document.classification]}</span>
            <span className={styles.badge} data-state={document.state}>{documentStateText(document)}</span>
          </div>
        </div>
        <p className={styles.cardLine}>
          {document.current_version
            ? archived
              ? `Bản công bố cuối: bản ${document.current_version.version_no} (đã lưu trữ)`
              : `Bản đang công bố: bản ${document.current_version.version_no} · ${document.current_version.file_name}`
            : 'Chưa có bản đang công bố.'}
        </p>
        {latestAwaitsPublish && <p className={styles.cardLine}>Đã duyệt, chờ công bố (bản {latest!.version_no}).</p>}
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
            {isManager && renderLevelForm(document, history)}
            {isManager && (
              <label className={styles.field}>
                <span>Ghi chú cho duyệt, công bố hoặc từ chối</span>
                <input value={notes[document.id] ?? ''} maxLength={1000} onChange={(e) => setNotes((current) => ({ ...current, [document.id]: e.target.value }))} disabled={busyKey !== null} />
              </label>
            )}
          </div>
        )}
      </li>
    )
  }

  const renderSpace = (space: SpaceRow | null, rows: CatalogDocument[], ungroupedLabel = 'Không thuộc không gian nào') => {
    const closed = space?.status === 'CLOSED'
    return (
      <div key={space?.id ?? 'none'} className={styles.group}>
        <div className={styles.panelHead}>
          <h4>
            {space ? `${space.name} · ${ZONE_LABEL[space.zone]}${space.due_on ? ` · hạn ${space.due_on}` : ''}${closed ? ' · đã đóng' : ''}` : ungroupedLabel}
          </h4>
          {space && !closed && (
            <div className={styles.rowActions}>
              <Button variant="secondary" size="sm" disabled={busyKey !== null} onClick={() => setDialog({ kind: 'new', space })}>Tạo tài liệu trong không gian</Button>
              {isManager && space.zone === 'PROJECTS' && (
                <Button variant="danger" size="sm" disabled={busyKey !== null} onClick={() => setDialog({ kind: 'closeSpace', space })}>Đóng dự án</Button>
              )}
            </div>
          )}
        </div>
        {rows.length === 0 ? <p className={styles.muted}>Chưa có tài liệu.</p> : <ul className={styles.cardList}>{rows.map(renderDocument)}</ul>}
      </div>
    )
  }

  const groups = spaces.map((space) => renderSpace(space, documents.filter((document) => document.space_id === space.id)))
  const loose = documents.filter((document) => document.space_id === null || !spaces.some((space) => space.id === document.space_id))

  return (
    <section aria-labelledby="managed-documents-heading" className={styles.panel}>
      <div className={styles.panelHead}>
        <h3 id="managed-documents-heading">Tài liệu quản lý</h3>
        <div className={styles.rowActions}>
          {isManager && (
            <Button variant="secondary" size="sm" disabled={busyKey !== null} onClick={() => setDialog({ kind: 'createSpace' })}>Tạo không gian</Button>
          )}
          <Button size="sm" onClick={() => setDialog({ kind: 'new' })} disabled={busyKey !== null}>
            <Plus size={16} aria-hidden="true" />
            Tạo tài liệu mới
          </Button>
        </div>
      </div>
      {documents.length === 0 && spaces.length === 0 && !spacesFailed ? (
        <p className={styles.empty}>Chưa có tài liệu quản lý. Nhận nuôi một tệp phẳng hoặc tạo tài liệu mới.</p>
      ) : spacesFailed ? (
        renderSpace(null, documents, 'Chưa xếp theo không gian')
      ) : (
        <>
          {groups}
          {(loose.length > 0 || spaces.length === 0) && renderSpace(null, loose)}
        </>
      )}
      {dialog?.kind === 'new' && (
        <UploadDialog space={dialog.space} onClose={closeUpload} onDone={(documentId) => finishDialog(documentId, 'Đã tạo tài liệu với bản nháp 1. Gửi duyệt khi sẵn sàng.')} />
      )}
      {dialog?.kind === 'version' && (
        <UploadDialog document={dialog.document} onClose={closeUpload} onDone={(documentId) => finishDialog(documentId, 'Đã tạo bản nháp mới. Gửi duyệt khi sẵn sàng.')} />
      )}
      {dialog?.kind === 'withdraw' && (
        <WithdrawDialog
          document={dialog.document}
          busy={busyKey === `withdraw:${dialog.document.id}`}
          onClose={() => setDialog(null)}
          onConfirm={() => {
            const target = dialog.document
            const current = target.current_version!.id
            const intent = `withdraw:${target.id}:${current}`
            setDialog(null)
            void act(`withdraw:${target.id}`, target.id, () => lifecycleApi.withdraw(target.id, current, notes[target.id]?.trim() || null, keyFor(intent)), `Đã rút ${target.title} khỏi công bố.`, undefined, () => delete keysRef.current[intent])
          }}
        />
      )}
      {dialog?.kind === 'createSpace' && (
        <CreateSpaceDialog onClose={() => setDialog(null)} onDone={() => { setDialog(null); void reload() }} notify={notify} />
      )}
      {dialog?.kind === 'closeSpace' && (
        <CloseSpaceDialog
          space={dialog.space}
          documents={documents.filter((document) => document.space_id === dialog.space.id && document.state !== 'ARCHIVED')}
          onClose={() => setDialog(null)}
          onDone={() => { setDialog(null); void reload() }}
          onRefresh={reload}
          notify={notify}
        />
      )}
    </section>
  )
}
