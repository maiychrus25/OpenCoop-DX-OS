// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useId, useState } from 'react'
import { Button } from '@/components/ui/Button'
import type { IssueRow } from './issue-labels'
import styles from './issue-queue.module.css'

export type CloseOutcome = 'RESOLVED' | 'DISMISSED'
export type IssueActionKind = 'ack' | CloseOutcome
export interface PendingAction { id: string; action: IssueActionKind }

/** Counted as the route counts the note: trimmed, UTF-16 length (the route's zod schema). */
export const NOTE_MIN = 10
export const NOTE_MAX = 2000
export const REF_MAX = 200

interface Props {
  item: IssueRow
  /** The id of the item's rule heading: each control is described by it, so a screen reader says which item it is. */
  headingId: string
  /** The item carries the "Loại khỏi KPI" mark: closing it clears the mark, and the line says so. */
  excluded: boolean
  locked: boolean
  pending: PendingAction | null
  onAcknowledge: () => void
  onClose: (outcome: CloseOutcome, note: string, ref: string) => void
}

/** The actions of one open item: "Đã nhận", and the two closing actions that need a note. The queue owns the requests. */
export function IssueActions({ item, headingId, excluded, locked, pending, onAcknowledge, onClose }: Props) {
  const [note, setNote] = useState('')
  const [ref, setRef] = useState('')
  const noteId = useId()
  const refId = useId()
  const counterId = useId()
  const markId = useId()
  const closeDescribedBy = excluded ? `${headingId} ${markId}` : headingId
  const noteLength = note.trim().length
  const noteReady = noteLength >= NOTE_MIN && noteLength <= NOTE_MAX
  const busy = locked || pending !== null
  const spins = (action: IssueActionKind) => pending?.id === item.id && pending.action === action

  return (
    <div className={styles.actions}>
      {item.status === 'OPEN' && (
        <Button variant="secondary" size="md" aria-label="Đã nhận" aria-describedby={headingId} isLoading={spins('ack')} disabled={busy} onClick={onAcknowledge}>Đã nhận</Button>
      )}
      <div className={styles.closeForm}>
        <label htmlFor={noteId} className={styles.label}>Ghi chú (ít nhất {NOTE_MIN} ký tự)</label>
        <textarea id={noteId} className={styles.textarea} rows={2} value={note} aria-describedby={`${counterId} ${headingId}`} onChange={(event) => setNote(event.target.value)} />
        <p id={counterId} className={styles.count}>{noteLength}/{NOTE_MAX}</p>
        <label htmlFor={refId} className={styles.label}>Tham chiếu (không bắt buộc)</label>
        <input id={refId} type="text" className={styles.input} maxLength={REF_MAX} value={ref} aria-describedby={headingId} onChange={(event) => setRef(event.target.value)} />
        <div className={styles.closeButtons}>
          <Button variant="primary" size="md" aria-label="Đã xử lý" aria-describedby={closeDescribedBy} isLoading={spins('RESOLVED')} disabled={busy || !noteReady} onClick={() => onClose('RESOLVED', note.trim(), ref.trim())}>Đã xử lý</Button>
          <Button variant="secondary" size="md" aria-label="Bỏ qua" aria-describedby={closeDescribedBy} isLoading={spins('DISMISSED')} disabled={busy || !noteReady} onClick={() => onClose('DISMISSED', note.trim(), ref.trim())}>Bỏ qua</Button>
        </div>
        {excluded && <p id={markId} className={styles.count}>{"Đóng mục này sẽ bỏ dấu 'Loại khỏi KPI'."}</p>}
      </div>
    </div>
  )
}
