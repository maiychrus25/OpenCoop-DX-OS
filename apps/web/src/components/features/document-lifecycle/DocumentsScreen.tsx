// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useCallback, useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { toast } from 'sonner'
import { Button } from '@/components/ui'
import { DocumentView } from '@/components/features/document/DocumentView'
import { documentRoot } from '@/domain/document/document-namespace'
import styles from './DocumentLifecycle.module.css'
import { AdoptArchiveDialog } from './LifecycleDialogs'
import { ManagedDocumentsPanel } from './ManagedDocumentsPanel'
import { RagPhasePanel } from './RagPhasePanel'
import { lifecycleApi, LifecycleError, type CatalogDocument, type SpaceRow } from './lifecycle-api'
import { errorMessage } from './lifecycle-copy'

interface DocumentsScreenProps {
  htxCode: string
  role: 'manager' | 'officer'
  canLabel: boolean
  variant?: 'officer'
}

type Probe = 'checking' | 'on' | 'off' | 'failed'

/**
 * The documents screen. The switch is read from the server: the catalogue answers 200 when `DXOS_DOC_LIFECYCLE` is on and 404 when it is
 * off. Off (404), the screen is the flat-file list exactly as before. Any other answer is a failure, shown with a retry, never read as off.
 */
export function DocumentsScreen({ htxCode, role, canLabel, variant }: DocumentsScreenProps) {
  const { data: session } = useSession()
  const userId = session?.user?.id ?? null
  const [probe, setProbe] = useState<Probe>('checking')
  const [attempt, setAttempt] = useState(0)
  const [documents, setDocuments] = useState<CatalogDocument[]>([])
  const [spaces, setSpaces] = useState<SpaceRow[]>([])
  const [spacesFailed, setSpacesFailed] = useState(false)
  const [pendingAdopt, setPendingAdopt] = useState<{ key: string; name: string } | null>(null)
  const [adopting, setAdopting] = useState(false)

  // Error toasts stay until the person dismisses them; success toasts go away by themselves.
  // The id is the text: the same error again replaces the earlier toast instead of stacking (R5).
  const notify = useCallback((tone: 'ok' | 'error', text: string) => {
    if (tone === 'ok') toast.success(text)
    else toast.error(text, { id: text, duration: Infinity, closeButton: true })
  }, [])

  // The spaces are read on their own: a failure there keeps the catalogue and says so.
  const loadSpaces = useCallback(async () => {
    try {
      setSpaces(await lifecycleApi.spaces())
      setSpacesFailed(false)
    } catch {
      setSpacesFailed(true)
    }
  }, [])

  // Resolves to whether the catalogue was read; it never rejects, so a dialog can say what happened.
  const reload = useCallback(async () => {
    const [read] = await Promise.all([
      lifecycleApi.catalog().then((rows) => {
        setDocuments(rows)
        return true
      }, (error: unknown) => {
        notify('error', errorMessage(error))
        return false
      }),
      loadSpaces(),
    ])
    return read
  }, [loadSpaces, notify])

  useEffect(() => {
    let cancelled = false
    setProbe('checking')
    lifecycleApi.catalog()
      .then((rows) => {
        if (cancelled) return
        setDocuments(rows)
        setProbe('on')
        void loadSpaces()
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setProbe(error instanceof LifecycleError && error.status === 404 ? 'off' : 'failed')
      })
    return () => {
      cancelled = true
    }
  }, [attempt, loadSpaces])

  const adoptFile = async (file: { key: string; name: string }, archived: boolean) => {
    setAdopting(true)
    try {
      await lifecycleApi.adopt(file.key)
      notify('ok', archived
        ? `Đã nhận nuôi "${file.name}" thành tài liệu lưu trữ. Tài liệu này không thể công bố${role === 'manager' ? '.' : '; chỉ quản lý còn thấy tài liệu này.'}`
        : `Đã nhận nuôi "${file.name}" thành tài liệu quản lý. Bản 1 là bản nháp; hãy bấm Gửi duyệt.`)
      setPendingAdopt(null)
      await reload()
    } catch (error) {
      notify('error', errorMessage(error))
    } finally {
      setAdopting(false)
    }
  }

  // A file under Archives is adopted as an archived document, so the person is told first.
  const askAdopt = (file: { key: string; name: string }) => {
    if (file.key.startsWith(`${documentRoot(htxCode)}Archives/`)) setPendingAdopt(file)
    else void adoptFile(file, false)
  }

  const lifecycleOn = probe === 'on'

  return (
    <>
      <DocumentView htxCode={htxCode} canLabel={canLabel} variant={variant} onAdopt={lifecycleOn ? askAdopt : undefined} />
      {probe === 'failed' && (
        <div className={styles.lifecycle}>
          <section className={styles.panel}>
            <p role="alert" className={styles.error}>Chưa kiểm tra được tình trạng tính năng tài liệu quản lý. Thử lại sau.</p>
            <div className={styles.rowActions}>
              <Button variant="secondary" size="sm" onClick={() => setAttempt((n) => n + 1)}>Thử lại</Button>
            </div>
          </section>
        </div>
      )}
      {lifecycleOn && (
        <div className={styles.lifecycle}>
          {spacesFailed && (
            <section className={styles.panel}>
              <p role="alert" className={styles.error}>Chưa tải được danh sách không gian, nên tài liệu bên dưới chưa được xếp theo không gian.</p>
              <div className={styles.rowActions}>
                <Button variant="secondary" size="sm" onClick={() => void loadSpaces()}>Thử lại</Button>
              </div>
            </section>
          )}
          <ManagedDocumentsPanel role={role} userId={userId} documents={documents} spaces={spaces} reload={reload} spacesFailed={spacesFailed} notify={notify} />
          {role === 'manager' && <RagPhasePanel userId={userId} documents={documents} notify={notify} />}
        </div>
      )}
      {pendingAdopt && (
        <AdoptArchiveDialog
          fileName={pendingAdopt.name}
          busy={adopting}
          onClose={() => setPendingAdopt(null)}
          onConfirm={() => void adoptFile(pendingAdopt, true)}
        />
      )}
    </>
  )
}
