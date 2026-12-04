// SPDX-FileCopyrightText: 2026 OpenTea Developers
// SPDX-License-Identifier: MIT

'use client'

import React, { useCallback, useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { DocumentView } from '@/components/features/document/DocumentView'
import styles from './DocumentLifecycle.module.css'
import { ManagedDocumentsPanel } from './ManagedDocumentsPanel'
import { RagPhasePanel } from './RagPhasePanel'
import { lifecycleApi, type CatalogDocument } from './lifecycle-api'
import { errorMessage } from './lifecycle-copy'

interface DocumentsScreenProps {
  htxCode: string
  role: 'manager' | 'officer'
  canLabel: boolean
  variant?: 'officer'
}

/**
 * The documents screen. The switch is read from the server: the catalogue answers 200 when `DXOS_DOC_LIFECYCLE` is on and 404 when
 * it is off. Off, the screen is the flat-file screen exactly as before; on, the flat list gains "adopt" and the managed section appears.
 */
export function DocumentsScreen({ htxCode, role, canLabel, variant }: DocumentsScreenProps) {
  const { data: session } = useSession()
  const userId = session?.user?.id ?? null
  const [lifecycleOn, setLifecycleOn] = useState(false)
  const [documents, setDocuments] = useState<CatalogDocument[]>([])
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)

  const notify = useCallback((tone: 'ok' | 'error', text: string) => setNotice({ tone, text }), [])

  const reload = useCallback(async () => {
    try {
      setDocuments(await lifecycleApi.catalog())
    } catch (error) {
      notify('error', errorMessage(error))
    }
  }, [notify])

  useEffect(() => {
    lifecycleApi.catalog()
      .then((rows) => {
        setDocuments(rows)
        setLifecycleOn(true)
      })
      .catch(() => setLifecycleOn(false))
  }, [])

  const adopt = async (file: { key: string; name: string }) => {
    try {
      await lifecycleApi.adopt(file.key)
      notify('ok', `Đã nhận nuôi "${file.name}" thành tài liệu quản lý. Bản 1 là bản nháp, chờ duyệt.`)
      await reload()
    } catch (error) {
      notify('error', errorMessage(error))
    }
  }

  return (
    <>
      <DocumentView htxCode={htxCode} canLabel={canLabel} variant={variant} onAdopt={lifecycleOn ? adopt : undefined} />
      {lifecycleOn && (
        <div className={styles.lifecycle}>
          {notice && (
            <p role={notice.tone === 'error' ? 'alert' : 'status'} className={notice.tone === 'error' ? styles.error : styles.success}>
              {notice.text}
            </p>
          )}
          <ManagedDocumentsPanel role={role} userId={userId} documents={documents} reload={reload} notify={notify} />
          {role === 'manager' && <RagPhasePanel userId={userId} documents={documents} notify={notify} />}
        </div>
      )}
    </>
  )
}
