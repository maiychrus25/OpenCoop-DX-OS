// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import type { TaskPriority } from '@/domain/notes/note-to-task'
import { vnDayOf } from '@/domain/shared/local-day'
import styles from './quick-notes.module.css'
import type { QuickNoteItem } from './NoteCard'
import { NOTE_TO_TASK_PRIORITIES, PRIORITY_LABEL, refusalMessage, toTaskBadRequestMessage } from './quick-notes-format'

const TITLE_MAX = 120
const DONE_WHEN_MAX = 300

interface Props {
  /** The note being turned into a task; null while the dialog is closed. */
  note: QuickNoteItem | null
  onClose: () => void
  /** A 201 or a 200: the task exists now. */
  onDone: () => void
}

/** "Chuyển thành việc": four fields, nothing copied from the note. The form lives only while the dialog is open, so it starts empty each time. */
export function NoteToTaskDialog({ note, onClose, onDone }: Props) {
  // A request in flight keeps the dialog open: Escape, the close button and the backdrop do nothing until its answer comes.
  const [busy, setBusy] = useState(false)
  return (
    <Modal isOpen={note !== null} onClose={() => !busy && onClose()} title="Chuyển thành việc" size="md">
      {note && <ToTaskForm key={note.id} note={note} busy={busy} setBusy={setBusy} onClose={onClose} onDone={onDone} />}
    </Modal>
  )
}

interface FormProps {
  note: QuickNoteItem
  busy: boolean
  setBusy: (busy: boolean) => void
  onClose: () => void
  onDone: () => void
}

function ToTaskForm({ note, busy, setBusy, onClose, onDone }: FormProps) {
  const ids = useId()
  // "Today" is the Vietnam day. Read when the dialog opens, and again after a 400 (the day may have passed while it stayed open).
  const [today, setToday] = useState(() => vnDayOf(new Date()))
  const [title, setTitle] = useState('')
  const [priority, setPriority] = useState<TaskPriority | ''>('')
  const [dueDate, setDueDate] = useState('')
  const [doneWhen, setDoneWhen] = useState('')
  const [error, setError] = useState('')
  // A ref, not the state: two submits in the same tick must not both send.
  const sending = useRef(false)

  const titleText = title.trim()
  const doneWhenText = doneWhen.trim()
  const titleTooLong = Array.from(titleText).length > TITLE_MAX
  const doneWhenTooLong = Array.from(doneWhenText).length > DONE_WHEN_MAX
  const dueTooEarly = dueDate !== '' && dueDate < today
  const valid = titleText.length >= 1 && !titleTooLong && priority !== '' && dueDate !== '' && !dueTooEarly && doneWhenText.length >= 1 && !doneWhenTooLong

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!valid || sending.current) return
    sending.current = true
    setBusy(true)
    setError('')
    try {
      const response = await fetch(`/api/workspace/notes/${note.id}/to-task`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title_vi: titleText, priority, due_date: dueDate, done_when_vi: doneWhenText }),
      })
      // 201 made the task and 200 found it already made: both close the dialog.
      if (response.ok) return onDone()
      if (response.status === 400) {
        setToday(vnDayOf(new Date()))
        setError(await toTaskBadRequestMessage(response))
      } else {
        setError(await refusalMessage(response))
      }
    } catch {
      setError('Không thực hiện được. Vui lòng thử lại sau.')
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  return (
    <form className={styles.dialog} onSubmit={submit}>
      <div className={styles.reference}>
        <p className={styles.referenceLabel}>Ghi chú để tham khảo</p>
        <p className={styles.referenceText}>{note.content}</p>
      </div>

      <div className={styles.field}>
        <label className={styles.label} htmlFor={`${ids}-title`}>Tên việc</label>
        <input id={`${ids}-title`} className={styles.input} value={title} aria-invalid={titleTooLong} aria-describedby={`${ids}-title-hint`} onChange={(e) => setTitle(e.target.value)} />
        <p id={`${ids}-title-hint`} className={titleTooLong ? styles.error : styles.hint}>
          {titleTooLong ? `Tên việc tối đa ${TITLE_MAX} ký tự.` : `Từ 1 đến ${TITLE_MAX} ký tự.`}
        </p>
      </div>

      <fieldset className={styles.fieldset}>
        <legend className={styles.label}>Mức ưu tiên</legend>
        <div className={styles.radios}>
          {NOTE_TO_TASK_PRIORITIES.map((value) => (
            <label key={value} className={`${styles.radio} ${styles.touch}`}>
              <input type="radio" name={`${ids}-priority`} value={value} checked={priority === value} onChange={() => setPriority(value)} />
              <span>{PRIORITY_LABEL[value]}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className={styles.field}>
        <label className={styles.label} htmlFor={`${ids}-due`}>Hạn làm</label>
        <input
          id={`${ids}-due`}
          type="date"
          className={`${styles.input} ${styles.dateInput}`}
          min={today}
          value={dueDate}
          aria-invalid={dueTooEarly}
          aria-describedby={`${ids}-due-hint`}
          onChange={(e) => setDueDate(e.target.value)}
        />
        <p id={`${ids}-due-hint`} className={dueTooEarly ? styles.error : styles.hint}>
          {dueTooEarly ? 'Hạn làm không được trước hôm nay.' : 'Tính theo ngày ở Việt Nam, không trước hôm nay.'}
        </p>
      </div>

      <div className={styles.field}>
        <label className={styles.label} htmlFor={`${ids}-done`}>Xong khi</label>
        <textarea
          id={`${ids}-done`}
          className={styles.textarea}
          rows={3}
          value={doneWhen}
          aria-invalid={doneWhenTooLong}
          aria-describedby={`${ids}-done-hint`}
          onChange={(e) => setDoneWhen(e.target.value)}
        />
        <p id={`${ids}-done-hint`} className={doneWhenTooLong ? styles.error : styles.hint}>
          {doneWhenTooLong ? `"Xong khi" tối đa ${DONE_WHEN_MAX} ký tự.` : `Từ 1 đến ${DONE_WHEN_MAX} ký tự.`}
        </p>
      </div>

      {error && <p role="alert" className={styles.error}>{error}</p>}
      <p className={styles.hint}>Việc tạo ra nằm trong danh sách việc của HTX; trưởng HTX xem được.</p>

      <div className={styles.dialogActions}>
        <Button variant="secondary" size="md" className={styles.touch} disabled={busy} onClick={onClose}>Hủy</Button>
        <Button type="submit" size="md" className={styles.touch} disabled={!valid} isLoading={busy}>Chuyển thành việc</Button>
      </div>
    </form>
  )
}
