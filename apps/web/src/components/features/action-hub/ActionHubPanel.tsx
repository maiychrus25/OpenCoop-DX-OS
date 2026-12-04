// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Skeleton } from '@/components/ui/Skeleton'
import boardStyles from '@/components/features/board/board.module.css'
import type { ActionHub } from '@/application/action-hub/GetActionHubUseCase'
import { redirectToLogin } from '@/lib/api/redirect-to-login'
import { ActionHubContent } from './ActionHubContent'
import styles from './action-hub.module.css'

type HubState = { kind: 'loading' } | { kind: 'ready'; hub: ActionHub; busy: boolean } | { kind: 'forbidden' } | { kind: 'error' }

const HEADING_ID = 'action-hub-heading'
const LOAD_FAILED = 'Chưa tải được việc cần làm trước. Vui lòng thử lại.'
const FORBIDDEN = 'Vai trò này không có danh sách việc cần làm trước.'

/** The role home's action list: reads GET /api/action-hub on mount and on "Thử lại". A retry keeps the loaded answer on screen (busy) and moves focus to the heading when the new answer or the error arrives. Read only: every action is a link. */
export function ActionHubPanel() {
  const [state, setState] = useState<HubState>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const focusOnAnswer = useRef(false)

  useEffect(() => {
    let current = true
    // The first load shows the skeleton; a retry keeps a loaded answer on screen and marks it busy.
    setState((prev) => (prev.kind === 'ready' ? { ...prev, busy: true } : { kind: 'loading' }))
    fetch('/api/action-hub')
      .then(async (response): Promise<HubState> => {
        if (response.status === 401) {
          redirectToLogin()
          return { kind: 'loading' }
        }
        if (response.status === 403) return { kind: 'forbidden' }
        if (!response.ok) return { kind: 'error' }
        const body = (await response.json()) as { data: ActionHub }
        return { kind: 'ready', hub: body.data, busy: false }
      })
      .catch((): HubState => ({ kind: 'error' }))
      .then((next) => {
        if (current) setState(next)
      })
    return () => {
      current = false
    }
  }, [attempt])

  // The button that asked for a retry may be gone by now: focus goes to the heading once the answer is in.
  useEffect(() => {
    const settled = state.kind === 'forbidden' || state.kind === 'error' || (state.kind === 'ready' && !state.busy)
    if (settled && focusOnAnswer.current) {
      focusOnAnswer.current = false
      headingRef.current?.focus()
    }
  }, [state])

  const retry = () => {
    focusOnAnswer.current = true
    setAttempt((n) => n + 1)
  }
  const busy = state.kind === 'loading' || (state.kind === 'ready' && state.busy)

  return (
    <section className={styles.section} aria-labelledby={HEADING_ID} aria-busy={busy}>
      <h2 id={HEADING_ID} ref={headingRef} tabIndex={-1} className={styles.heading}>Việc cần làm trước</h2>
      {state.kind === 'loading' && (
        <div className={styles.content}>
          <p role="status" className={styles.muted}>Đang tải việc cần làm trước...</p>
          <div className={styles.skeletonTop}>
            <Skeleton variant="rect" height={44} />
            <Skeleton variant="rect" height={44} />
            <Skeleton variant="rect" height={44} />
          </div>
          <div className={boardStyles.grid}>
            <Skeleton variant="rect" height={150} />
            <Skeleton variant="rect" height={150} />
            <Skeleton variant="rect" height={150} />
            <Skeleton variant="rect" height={150} />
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
