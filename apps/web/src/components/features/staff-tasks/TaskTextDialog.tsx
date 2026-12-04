// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useId, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import kit from '@/components/features/farmer-web/kit.module.css'
import styles from './staff-tasks.module.css'
import type { StaffTaskItem } from './types'

/** The API takes at most 300 characters for a result or a reason. */
export const TASK_TEXT_MAX = 300

interface Props {
  task: StaffTaskItem
  title: string
  label: string
  submitLabel: string
  /** Shows "n/300 ký tự" under the field instead of the plain limit (the result of a done task). */
  counter?: boolean
  onClose: () => void
  /** Resolves to null when the task moved, or the message the dialog shows. */
  onSubmit: (text: string) => Promise<string | null>
}

/** One required text for a task: the result when the assignee hands a task over, the reason when an acceptor sends it back. */
export function TaskTextDialog({ task, title, label, submitLabel, counter, onClose, onSubmit }: Props) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const trimmed = text.trim()
  const counterId = useId()

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!trimmed || busy) return
    setBusy(true)
    setError('')
    const failure = await onSubmit(trimmed)
    setBusy(false)
    if (failure) setError(failure)
  }

  // While the send is in flight Escape, the backdrop and the close button do nothing: the text must survive until the answer.
  const close = busy ? () => undefined : onClose
  return (
    <Modal isOpen onClose={close} title={title} size="sm">
      <form className={styles.dialog} onSubmit={submit}>
        <p className={styles.hint}>{task.title_vi}</p>
        <label className={kit.fl}>
          {label}
          <textarea
            className={kit.inp}
            rows={4}
            maxLength={TASK_TEXT_MAX}
            value={text}
            required
            aria-invalid={!!error}
            aria-describedby={counter ? counterId : undefined}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        {counter
          ? <p id={counterId} className={styles.counter}>{text.length}/{TASK_TEXT_MAX} ký tự</p>
          : <p className={styles.hint}>Tối đa {TASK_TEXT_MAX} ký tự.</p>}
        {error && <p role="alert" className={styles.error}>{error}</p>}
        <div className={styles.dialogActions}>
          <Button variant="secondary" size="sm" onClick={close} disabled={busy}>Hủy</Button>
          <Button type="submit" size="sm" disabled={!trimmed} isLoading={busy}>{submitLabel}</Button>
        </div>
      </form>
    </Modal>
  )
}
