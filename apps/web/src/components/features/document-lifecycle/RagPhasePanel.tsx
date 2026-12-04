// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui'
import styles from './DocumentLifecycle.module.css'
import { lifecycleApi, type CatalogDocument, type RagDifference, type RagPhase, type RagStatus } from './lifecycle-api'
import { DIFFERENCE_NOTE, errorMessage, LEVEL_LABEL, ONE_MANAGER_NOTE, PHASE_LABEL, PHASE_STEPS, SELF_APPROVAL } from './lifecycle-copy'
import type { Notify } from './ManagedDocumentsPanel'

interface RagPhasePanelProps {
  /** The signed-in manager; the person who asked for a change never approves it. Null while the session is loading. */
  userId: string | null
  /** Only to name the documents in a difference; the difference itself is the API's. */
  documents: CatalogDocument[]
  notify: Notify
}

/** Manager only (the API answers an officer 403). Shows the phase, one step at a time, and the stored difference of a pending change. */
export function RagPhasePanel({ userId, documents, notify }: RagPhasePanelProps) {
  const [status, setStatus] = useState<RagStatus | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setStatus(await lifecycleApi.ragStatus())
      setLoadError(null)
    } catch (error) {
      setLoadError(errorMessage(error))
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const run = async (done: string, task: () => Promise<unknown>, failureOf: (error: unknown) => string = errorMessage) => {
    setBusy(true)
    try {
      await task()
      notify('ok', done)
      await load()
    } catch (error) {
      notify('error', failureOf(error))
    } finally {
      setBusy(false)
    }
  }

  const titleOf = (id: string) => documents.find((document) => document.id === id)?.title ?? 'Tài liệu không còn trong danh mục'

  const renderDifference = (difference: RagDifference) => (
    <div className={styles.difference}>
      <p>
        Vào phạm vi đọc: {difference.entering.length} tài liệu. Ra khỏi phạm vi: {difference.leaving.length} tài liệu.
        Tệp phẳng đã gắn nhãn vào: {difference.legacy_files_entering}; ra: {difference.legacy_files_leaving}.
      </p>
      <p className={styles.muted}>{DIFFERENCE_NOTE}</p>
      {difference.entering.length > 0 && (
        <>
          <p className={styles.muted}>Sẽ vào:</p>
          <ul>{difference.entering.map((entry) => <li key={entry.id}>{titleOf(entry.id)} · {LEVEL_LABEL[entry.level]}</li>)}</ul>
        </>
      )}
      {difference.leaving.length > 0 && (
        <>
          <p className={styles.muted}>Sẽ ra:</p>
          <ul>{difference.leaving.map((entry) => <li key={entry.id}>{titleOf(entry.id)} · {LEVEL_LABEL[entry.level]}</li>)}</ul>
        </>
      )}
    </div>
  )

  if (loadError) {
    return (
      <section className={styles.panel}>
        <p role="alert" className={styles.error}>{loadError}</p>
        <div className={styles.rowActions}>
          <Button variant="secondary" size="sm" onClick={() => void load()}>Thử lại</Button>
        </div>
      </section>
    )
  }
  if (!status) return <section className={styles.panel}><p className={styles.muted}>Đang tải phạm vi đọc của trợ lý…</p></section>

  const pending = status.pending
  return (
    <section aria-labelledby="rag-phase-heading" className={styles.panel}>
      <h3 id="rag-phase-heading">Phạm vi đọc của trợ lý</h3>
      <p><strong>Hiện tại:</strong> {PHASE_LABEL[status.phase]}</p>

      {pending && (
        <div className={styles.pendingBox} data-testid="rag-pending">
          <p>
            <strong>Đang chờ duyệt:</strong> chuyển sang {PHASE_LABEL[pending.to_phase]}
            {userId !== null && pending.requested_by_id === userId && ' Anh/chị là người yêu cầu; cần một quản lý khác duyệt.'}
            {userId !== null && pending.requested_by_id !== userId && ' Người yêu cầu là quản lý khác.'}
          </p>
          {renderDifference(pending.difference)}
          {userId !== null && pending.requested_by_id !== userId && (
            <Button isLoading={busy} disabled={busy} onClick={() => void run('Đã duyệt. Phạm vi đọc của trợ lý đã đổi.', () => lifecycleApi.approvePhase(pending.id), (e) => errorMessage(e, SELF_APPROVAL.phase))}>
              Duyệt yêu cầu
            </Button>
          )}
        </div>
      )}

      <p className={styles.muted}>{ONE_MANAGER_NOTE}</p>
      <div className={styles.rowActions}>
        {PHASE_STEPS[status.phase].map((to: RagPhase) => (
          <Button key={to} variant="secondary" disabled={busy} onClick={() => void run(`Đã gửi yêu cầu chuyển sang giai đoạn ${to}. Cần một quản lý khác duyệt.`, () => lifecycleApi.requestPhase(to))}>
            Yêu cầu chuyển sang giai đoạn {to}
          </Button>
        ))}
      </div>
      {pending && <p className={styles.muted}>Yêu cầu mới sẽ thay yêu cầu đang chờ.</p>}

      {status.history.length > 0 && (
        <>
          <h4>Lịch sử đổi giai đoạn</h4>
          <ul className={styles.historyList}>
            {status.history.slice(-5).reverse().map((change) => (
              <li key={change.seq}>
                {change.from_phase} → {change.to_phase} · duyệt lúc {new Date(change.approved_at).toLocaleString('vi-VN')}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
