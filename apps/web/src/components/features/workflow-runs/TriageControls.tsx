// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useId, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui'
import { TRIAGE_REASON_CODES, type RunStatus, type TriageAction, type TriageReasonCode } from '@/domain/workflow-core/run-view'
import { NOT_TRIAGEABLE_SENTENCE, RETRY_OFF_SENTENCE, TRIAGE_FAILED_SENTENCE, TRIAGE_REASON_LABEL } from './labels'
import styles from './WorkflowRuns.module.css'

type Props = { runId: string | null; status: RunStatus; retryEnabled: boolean }

/** The only client part of the runs page: a reason code and one POST per click. Runs without an id, or not in a triage state, have no buttons. */
export function TriageControls({ runId, status, retryEnabled }: Props) {
  const router = useRouter()
  const reasonId = useId()
  const [reason, setReason] = useState<TriageReasonCode | ''>('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const inFlight = useRef(false)

  if (runId === null || (status !== 'dead_letter' && status !== 'failed')) return null
  const canRetry = status === 'dead_letter'

  async function send(action: TriageAction) {
    if (inFlight.current || reason === '') return
    inFlight.current = true
    setBusy(true)
    setMessage(null)
    try {
      const response = await fetch(`/api/workflow-runs/${runId}/triage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, reason_code: reason }),
      })
      if (response.ok) {
        router.refresh()
        return
      }
      const payload = await response.json().catch(() => null)
      const code = payload?.error?.code
      if (code === 'RETRY_DISABLED') setMessage(RETRY_OFF_SENTENCE)
      else if (code === 'RUN_NOT_TRIAGEABLE') {
        setMessage(NOT_TRIAGEABLE_SENTENCE)
        router.refresh()
      } else setMessage(TRIAGE_FAILED_SENTENCE)
    } catch {
      setMessage(TRIAGE_FAILED_SENTENCE)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  return (
    <div className={styles.triage}>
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
            isLoading={busy}
            disabled={reason === '' || !retryEnabled}
            aria-describedby={retryEnabled ? undefined : `${reasonId}-retry-off`}
            onClick={() => send('retry')}
          >
            Thử lại một lần
          </Button>
        )}
        <Button variant="ghost" size="sm" isLoading={busy} disabled={reason === ''} onClick={() => send('dismiss')}>
          Bỏ qua
        </Button>
      </div>
      {canRetry && !retryEnabled && <p id={`${reasonId}-retry-off`} className={styles.hint}>{RETRY_OFF_SENTENCE}</p>}
      <p aria-live="polite" className={styles.hint}>{message}</p>
    </div>
  )
}
