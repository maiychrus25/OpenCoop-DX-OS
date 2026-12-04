// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Skeleton } from '@/components/ui/Skeleton'
import boardStyles from '@/components/features/board/board.module.css'
import type { ActionHub } from '@/application/action-hub/GetActionHubUseCase'
import { redirectToLogin } from '@/lib/api/redirect-to-login'
import { ActionHubContent } from './ActionHubContent'
import styles from './action-hub.module.css'

type HubState = { kind: 'loading' } | { kind: 'ready'; hub: ActionHub } | { kind: 'forbidden' } | { kind: 'error' }

const HEADING_ID = 'action-hub-heading'
const LOAD_FAILED = 'Chưa tải được việc cần làm trước. Vui lòng thử lại.'
const FORBIDDEN = 'Vai trò này không có danh sách việc cần làm trước.'

/** The role home's action list: reads GET /api/action-hub once on mount and on "Thử lại". Read only: every action is a link. */
export function ActionHubPanel() {
  const [state, setState] = useState<HubState>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let current = true
    setState({ kind: 'loading' })
    fetch('/api/action-hub')
      .then(async (response): Promise<HubState> => {
        if (response.status === 401) {
          redirectToLogin()
          return { kind: 'loading' }
        }
        if (response.status === 403) return { kind: 'forbidden' }
        if (!response.ok) return { kind: 'error' }
        const body = (await response.json()) as { data: ActionHub }
        return { kind: 'ready', hub: body.data }
      })
      .catch((): HubState => ({ kind: 'error' }))
      .then((next) => {
        if (current) setState(next)
      })
    return () => {
      current = false
    }
  }, [attempt])

  const retry = () => setAttempt((n) => n + 1)

  return (
    <section className={styles.section} aria-labelledby={HEADING_ID}>
      <h2 id={HEADING_ID} className={styles.heading}>Việc cần làm trước</h2>
      {state.kind === 'loading' && (
        <div aria-busy="true" className={styles.content}>
          <p role="status" className={styles.muted}>Đang tải việc cần làm trước...</p>
          <div className={styles.skeletonTop}>
            <Skeleton variant="rect" height={44} />
            <Skeleton variant="rect" height={44} />
            <Skeleton variant="rect" height={44} />
          </div>
          <div className={boardStyles.grid}>
            <Skeleton variant="rect" height={120} />
            <Skeleton variant="rect" height={120} />
          </div>
        </div>
      )}
      {state.kind === 'error' && (
        <div className={styles.content}>
          <p role="alert" className={styles.failed}>{LOAD_FAILED}</p>
          <Button variant="secondary" size="md" className={styles.retry} onClick={retry}>Thử lại</Button>
        </div>
      )}
      {state.kind === 'forbidden' && <p className={styles.muted}>{FORBIDDEN}</p>}
      {state.kind === 'ready' && <ActionHubContent hub={state.hub} onRetry={retry} />}
    </section>
  )
}
