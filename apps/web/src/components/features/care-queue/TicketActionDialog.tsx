// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { PAUSE_REASONS, REOPEN_REASONS, refusalMessage, topicText } from './care-queue-format'
import styles from './care-queue.module.css'
import type { ActionKind } from './TicketCard'
import type { CareTicket } from './types'

const TITLE: Record<ActionKind, string> = { pause: 'Tạm dừng phiếu', resume: 'Tiếp tục phiếu', reopen: 'Mở lại phiếu' }
const SUBMIT: Record<ActionKind, string> = { pause: 'Tạm dừng', resume: 'Tiếp tục', reopen: 'Mở lại' }
const DONE: Record<ActionKind, string> = { pause: 'Đã tạm dừng phiếu.', resume: 'Đã tiếp tục phiếu.', reopen: 'Đã mở lại phiếu.' }
const HINT: Record<ActionKind, string> = {
  pause: 'Đồng hồ phản hồi vẫn chạy; đồng hồ giải quyết dừng lại.',
  resume: 'Đồng hồ giải quyết chạy lại từ lúc này.',
  reopen: 'Phiếu mở lại, người phụ trách giữ nguyên. Hội thoại vẫn đóng.',
}

interface Props {
  kind: ActionKind
  ticket: CareTicket
  /** The request went through: the parent closes this dialog and reads the list and the summary again. */
  onDone: (message: string) => void
  /** The server refused (409 or 422): the dialog stays open with the sentence, and the parent reads the list again. */
  onRefused: () => void
  onClose: () => void
}

/** Pause and reopen take one reason from the closed list (no free text); resume is a plain confirm. Body is exactly `{ reason_code }`. */
export function TicketActionDialog({ kind, ticket, onDone, onRefused, onClose }: Props) {
  const groupName = useId()
  const reasons = kind === 'pause' ? PAUSE_REASONS : kind === 'reopen' ? REOPEN_REASONS : null
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const inFlight = useRef(false)
  const canSubmit = !busy && (reasons === null || reason !== '')

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    // A second submit while the first is in flight (double click, Enter held) sends nothing.
    if (!canSubmit || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError('')
    try {
      const init: RequestInit = reasons
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason_code: reason }) }
        : { method: 'POST' }
      const response = await fetch(`/api/care/tickets/${ticket.id}/${kind}`, init)
      if (response.ok) {
        onDone(DONE[kind])
        return
      }
      const json = await response.json().catch(() => null)
      setError(refusalMessage(json?.error?.code))
      onRefused()
    } catch {
      setError(refusalMessage(undefined))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  // While a request is in flight Escape, the backdrop and Hủy do nothing, so the answer still lands on an open dialog.
  const close = busy ? () => undefined : onClose
  return (
    <Modal isOpen onClose={close} title={TITLE[kind]} size="sm">
      <form className={styles.dialog} onSubmit={submit}>
        <p className={styles.hint}>{ticket.customerLabel} · {topicText(ticket.topic)}</p>
        <p className={styles.hint}>{HINT[kind]}</p>
        {reasons && (
          <fieldset className={styles.fieldset}>
            <legend className={styles.legend}>Lý do</legend>
            {reasons.map(([code, label]) => (
              <label key={code} className={styles.radio}>
                <input type="radio" name={groupName} value={code} checked={reason === code} disabled={busy} onChange={() => setReason(code)} />
                {label}
              </label>
            ))}
          </fieldset>
        )}
        {error && <p role="alert" className={styles.error}>{error}</p>}
        <div className={styles.dialogActions}>
          <Button variant="secondary" size="sm" onClick={close} disabled={busy}>Hủy</Button>
          <Button type="submit" size="sm" disabled={!canSubmit} isLoading={busy}>{SUBMIT[kind]}</Button>
        </div>
      </form>
    </Modal>
  )
}
