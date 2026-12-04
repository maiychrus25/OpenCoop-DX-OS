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
  const [pendingAdopt, setPendingAdopt] = useState<{ key: string; name: string } | null>(null)
  const [adopting, setAdopting] = useState(false)

  const notify = useCallback((tone: 'ok' | 'error', text: string) => {
    if (tone === 'ok') toast.success(text)
    else toast.error(text)
  }, [])

  const reload = useCallback(async () => {
    try {
      const [rows, spaceRows] = await Promise.all([lifecycleApi.catalog(), lifecycleApi.spaces()])
      setDocuments(rows)
      setSpaces(spaceRows)
    } catch (error) {
      notify('error', errorMessage(error))
    }
  }, [notify])

  useEffect(() => {
    let cancelled = false
    setProbe('checking')
    lifecycleApi.catalog()
      .then(async (rows) => {
        if (cancelled) return
        setDocuments(rows)
        setProbe('on')
        const spaceRows = await lifecycleApi.spaces().catch(() => null)
        if (!cancelled && spaceRows) setSpaces(spaceRows)
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setProbe(error instanceof LifecycleError && error.status === 404 ? 'off' : 'failed')
      })
    return () => {
      cancelled = true
    }
  }, [attempt])

  const adoptFile = async (file: { key: string; name: string }) => {
    setAdopting(true)
    try {
      await lifecycleApi.adopt(file.key)
      notify('ok', `Đã nhận nuôi "${file.name}" thành tài liệu quản lý. Bản 1 là bản nháp; hãy bấm Gửi duyệt.`)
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
    else void adoptFile(file)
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
          <ManagedDocumentsPanel role={role} userId={userId} documents={documents} spaces={spaces} reload={reload} notify={notify} />
          {role === 'manager' && <RagPhasePanel userId={userId} documents={documents} notify={notify} />}
        </div>
      )}
      {pendingAdopt && (
        <AdoptArchiveDialog
          fileName={pendingAdopt.name}
          busy={adopting}
          onClose={() => setPendingAdopt(null)}
          onConfirm={() => void adoptFile(pendingAdopt)}
        />
      )}
    </>
  )
}
