// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useId, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui'
import { TRIAGE_REASON_CODES, type RunStatus, type TriageAction, type TriageReasonCode } from '@/domain/workflow-core/run-view'
import {
  NOT_TRIAGEABLE_SENTENCE,
  RETRY_OFF_SENTENCE,
  RUN_GONE_SENTENCE,
  TRIAGE_DONE_SENTENCE,
  TRIAGE_FAILED_SENTENCE,
  TRIAGE_REASON_LABEL,
} from './labels'
import styles from './WorkflowRuns.module.css'

type Props = { runId: string | null; status: RunStatus; retryEnabled: boolean }

const RETRY_LABEL = 'Thử lại một lần'
const DISMISS_LABEL = 'Bỏ qua'

/**
 * The only client part of the runs page: a reason code and one POST per click. The live region outlives the buttons: a refresh after an
 * answer can move the run out of its triage state, and the sentence about that answer must stay on screen. Focus goes to the region, which stays.
 */
export function TriageControls({ runId, status, retryEnabled }: Props) {
  const router = useRouter()
  const reasonId = useId()
  const [reason, setReason] = useState<TriageReasonCode | ''>('')
  const [busy, setBusy] = useState<TriageAction | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [retryOff, setRetryOff] = useState(false)
  const inFlight = useRef(false)
  const region = useRef<HTMLParagraphElement>(null)

  const triageable = runId !== null && (status === 'dead_letter' || status === 'failed')
  if (!triageable && message === null) return null
  const canRetry = status === 'dead_letter'
  const retryAllowed = retryEnabled && !retryOff
  // The live region already says the sentence after RETRY_DISABLED, so the hint steps aside: the sentence appears once.
  const retryHint = canRetry && !retryAllowed && message !== RETRY_OFF_SENTENCE

  function finish(text: string, refresh: boolean) {
    setMessage(text)
    if (refresh) router.refresh()
    region.current?.focus()
  }

  async function send(action: TriageAction) {
    if (inFlight.current || reason === '' || runId === null) return
    inFlight.current = true
    setBusy(action)
    setMessage(null)
    try {
      const response = await fetch(`/api/workflow-runs/${runId}/triage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, reason_code: reason }),
      })
      if (response.ok) return finish(TRIAGE_DONE_SENTENCE, true)
      const payload = await response.json().catch(() => null)
      const code = payload?.error?.code
      if (code === 'RETRY_DISABLED') {
        setRetryOff(true)
        return finish(RETRY_OFF_SENTENCE, true)
      }
      if (code === 'RUN_NOT_TRIAGEABLE') return finish(NOT_TRIAGEABLE_SENTENCE, true)
      if (response.status === 404) return finish(RUN_GONE_SENTENCE, true)
      return finish(TRIAGE_FAILED_SENTENCE, false)
    } catch {
      finish(TRIAGE_FAILED_SENTENCE, false)
    } finally {
      inFlight.current = false
      setBusy(null)
    }
  }

  return (
    <div className={styles.triage}>
      {triageable && (
        <>
          <label htmlFor={reasonId} className={styles.triageLabel}>Lý do</label>
          <select id={reasonId} className={styles.select} value={reason} onChange={(event) => setReason(event.target.value as TriageReasonCode | '')}>
            <option value="">Chọn lý do</option>
            {TRIAGE_REASON_CODES.map((code) => (
              <option key={code} value={code}>{TRIAGE_REASON_LABEL[code]}</option>
            ))}
          </select>
          <div className={styles.triageButtons}>
            {canRetry && (
              <Button
                variant="secondary"
                size="sm"
                aria-label={RETRY_LABEL}
                isLoading={busy === 'retry'}
                disabled={reason === '' || !retryAllowed || busy !== null}
                aria-describedby={retryHint ? `${reasonId}-retry-off` : undefined}
                onClick={() => send('retry')}
              >
                {RETRY_LABEL}
              </Button>
            )}
            <Button variant="ghost" size="sm" aria-label={DISMISS_LABEL} isLoading={busy === 'dismiss'} disabled={reason === '' || busy !== null} onClick={() => send('dismiss')}>
              {DISMISS_LABEL}
            </Button>
          </div>
          {retryHint && <p id={`${reasonId}-retry-off`} className={styles.hint}>{RETRY_OFF_SENTENCE}</p>}
        </>
      )}
      <p ref={region} tabIndex={-1} aria-live="polite" className={styles.hint}>{message}</p>
    </div>
  )
}
