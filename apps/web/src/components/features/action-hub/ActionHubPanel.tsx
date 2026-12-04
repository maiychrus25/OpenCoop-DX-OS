// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Skeleton } from '@/components/ui/Skeleton'
import boardStyles from '@/components/features/board/board.module.css'
import type { ActionHub } from '@/application/action-hub/GetActionHubUseCase'
import type { BlockKey } from '@/domain/action-hub/action-hub'
import { redirectToLogin } from '@/lib/api/redirect-to-login'
import { ActionHubContent } from './ActionHubContent'
import { LOAD_FAILED, FORBIDDEN } from './action-hub-copy'
import styles from './action-hub.module.css'

/** `retryFailed` names the block whose retry failed while a loaded answer stays on screen. */
type HubState =
  | { kind: 'loading' }
  | { kind: 'ready'; hub: ActionHub; busy: boolean; retryFailed: BlockKey | null }
  | { kind: 'forbidden' }
  | { kind: 'error' }

const HEADING_ID = 'action-hub-heading'

/** The role home's action list. It reads GET /api/action-hub on mount and on "Thử lại". A retry keeps the loaded answer on screen (busy); a failed block retry keeps it too and names the failure in that block. Focus goes to the heading when a new answer arrives. Read only: every action is a link. `kpiRow` draws the KPI shapes of the loading skeleton, true only where the page shows KPI cards. */
export function ActionHubPanel({ kpiRow = false }: { kpiRow?: boolean }) {
  const [state, setState] = useState<HubState>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const focusOnAnswer = useRef(false)
  const retriedBlock = useRef<BlockKey | null>(null)

  useEffect(() => {
    let current = true
    // The first load shows the skeleton; a retry keeps a loaded answer on screen and marks it busy.
    setState((prev) => (prev.kind === 'ready' ? { ...prev, busy: true, retryFailed: null } : { kind: 'loading' }))
    fetch('/api/action-hub')
      .then(async (response): Promise<HubState> => {
        if (response.status === 401) {
          redirectToLogin()
          return { kind: 'loading' }
        }
        if (response.status === 403) return { kind: 'forbidden' }
        if (!response.ok) return { kind: 'error' }
        const body = (await response.json()) as { data: ActionHub }
        return { kind: 'ready', hub: body.data, busy: false, retryFailed: null }
      })
      .catch((): HubState => ({ kind: 'error' }))
      .then((next) => {
        if (!current) return
        setState((prev) => {
          // A failed block retry with a loaded answer on screen keeps that answer and names the block.
          if (next.kind === 'error' && prev.kind === 'ready' && retriedBlock.current !== null) {
            return { ...prev, busy: false, retryFailed: retriedBlock.current }
          }
          return next
        })
      })
    return () => {
      current = false
    }
  }, [attempt])

  // The heading takes focus once a new answer arrives. After a failed block retry the retry control is still on screen, so focus stays on it.
  useEffect(() => {
    const failedBlock = state.kind === 'ready' && state.retryFailed !== null
    const settled = state.kind === 'forbidden' || state.kind === 'error' || (state.kind === 'ready' && !state.busy)
    if (settled && focusOnAnswer.current) {
      focusOnAnswer.current = false
      if (!failedBlock) headingRef.current?.focus()
    }
  }, [state])

  const retry = (block?: BlockKey) => {
    retriedBlock.current = block ?? null
    focusOnAnswer.current = true
    setAttempt((n) => n + 1)
  }

  return (
    <section className={styles.section} aria-labelledby={HEADING_ID}>
      <h2 id={HEADING_ID} ref={headingRef} tabIndex={-1} className={styles.heading}>Việc cần làm trước</h2>
      {state.kind === 'loading' && (
        <>
          <p role="status" className={styles.muted}>Đang tải việc cần làm trước...</p>
          <div aria-busy="true" className={styles.content}>
            <div className={styles.skeletonTop}>
              <Skeleton variant="rect" height={44} />
              <Skeleton variant="rect" height={44} />
              <Skeleton variant="rect" height={44} />
            </div>
            {kpiRow && (
              <div data-testid="action-hub-kpi-skeleton" className={boardStyles.grid}>
                <Skeleton variant="rect" height={150} />
                <Skeleton variant="rect" height={150} />
                <Skeleton variant="rect" height={150} />
                <Skeleton variant="rect" height={150} />
              </div>
            )}
            <div className={boardStyles.grid}>
              <Skeleton variant="rect" height={120} />
              <Skeleton variant="rect" height={120} />
            </div>
          </div>
        </>
      )}
      {state.kind === 'error' && (
        <div className={styles.content}>
          <p role="alert" className={styles.failed}>{LOAD_FAILED}</p>
          <Button variant="secondary" size="md" className={styles.retry} onClick={() => retry()}>Thử lại</Button>
        </div>
      )}
      {state.kind === 'forbidden' && <p className={styles.muted}>{FORBIDDEN}</p>}
      {state.kind === 'ready' && <ActionHubContent hub={state.hub} onRetry={retry} busy={state.busy} retryFailedKey={state.retryFailed} />}
    </section>
  )
}
