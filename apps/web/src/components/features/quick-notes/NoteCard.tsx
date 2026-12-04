// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import Link from 'next/link'
import React, { useId, useState } from 'react'
import { Button } from '@/components/ui/Button'
import type { QuickNoteRole, TriageState } from '@/domain/notes/quick-note-rules'
import { TagField } from './TagField'
import { CONTENT_MAX, SETTABLE_STATES, STATE_LABEL, changedAt, isContentValid, refusalMessage } from './quick-notes-format'
import styles from './quick-notes.module.css'

/** One note as `GET /api/workspace/notes` returns it (the contract's QuickNote). */
export interface QuickNoteItem {
  id: string
  content: string
  tags: string[]
  triageState: TriageState
  linkedTaskId: string | null
  dataStatus: string
  createdAt: string
  updatedAt: string
}

interface Props {
  note: QuickNoteItem
  role: QuickNoteRole
  /** Called after a change went through: the list is read again. */
  onChanged: (message?: string) => void
  onConvert: (note: QuickNoteItem) => void
}

const ACTION_FAILED = 'Không thực hiện được. Vui lòng thử lại sau.'

/** One note: its text, tags, state and the actions its state allows. A converted note cannot change state or be archived. */
export function NoteCard({ note, role, onChanged, onConvert }: Props) {
  const selectId = useId()
  const [editing, setEditing] = useState(false)
  const [draftContent, setDraftContent] = useState(note.content)
  const [draftTags, setDraftTags] = useState<string[]>(note.tags)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const converted = note.triageState === 'converted'
  const archived = note.triageState === 'archived'
  const stateOptions: readonly TriageState[] = archived ? [...SETTABLE_STATES, 'archived'] : SETTABLE_STATES
  // The server trims before it counts (domain/notes/quick-note-rules.ts normalizeContent), so the counter does too.
  const draftLength = Array.from(draftContent.trim()).length
  const draftTooLong = draftLength > CONTENT_MAX

  /** One request on this note. A refusal shows its sentence in the card; the list is read again only when the change went through. */
  async function send(url: string, init: RequestInit): Promise<boolean> {
    setBusy(true)
    setError('')
    try {
      const response = await fetch(url, init)
      if (response.ok) {
        onChanged()
        return true
      }
      const sentence = await refusalMessage(response)
      // 404: the note is gone or not this person's, so its card leaves with the re-read; the panel shows the sentence instead.
      if (response.status === 404) onChanged(sentence)
      else setError(sentence)
      return false
    } catch {
      setError(ACTION_FAILED)
      return false
    } finally {
      setBusy(false)
    }
  }

  const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

  function changeState(state: TriageState) {
    void send(`/api/workspace/notes/${note.id}`, json('PATCH', { state }))
  }

  function archive() {
    void send(`/api/workspace/notes/${note.id}`, { method: 'DELETE' })
  }

  async function saveEdit() {
    const content = draftContent.trim()
    if (!isContentValid(content) || busy) return
    if (await send(`/api/workspace/notes/${note.id}`, json('PATCH', { content, tags: draftTags }))) setEditing(false)
  }

  function startEdit() {
    setDraftContent(note.content)
    setDraftTags(note.tags)
    setError('')
    setEditing(true)
  }

  return (
    <article className={styles.card}>
      <div className={styles.cardHead}>
        <span className={styles.stateBadge}>{STATE_LABEL[note.triageState]}</span>
        <time className={styles.meta} dateTime={note.updatedAt}>Cập nhật {changedAt(note.updatedAt)}</time>
      </div>

      {editing ? (
        <form
          className={styles.editForm}
          onSubmit={(event) => {
            event.preventDefault()
            void saveEdit()
          }}
        >
          <label className={styles.label} htmlFor={`${selectId}-edit`}>Nội dung ghi chú</label>
          <textarea
            id={`${selectId}-edit`}
            className={styles.textarea}
            rows={4}
            value={draftContent}
            aria-invalid={!isContentValid(draftContent)}
            aria-describedby={`${selectId}-counter`}
            onChange={(event) => setDraftContent(event.target.value)}
          />
          <span id={`${selectId}-counter`} className={draftTooLong ? styles.error : styles.hint}>
            {draftTooLong ? `Ghi chú tối đa ${CONTENT_MAX} ký tự.` : `${draftLength}/${CONTENT_MAX} ký tự`}
          </span>
          <TagField tags={draftTags} onChange={setDraftTags} />
          <div className={styles.actions}>
            <Button type="submit" size="md" className={styles.touch} disabled={!isContentValid(draftContent) || draftTooLong} isLoading={busy}>Lưu</Button>
            <Button variant="secondary" size="md" className={styles.touch} disabled={busy} onClick={() => setEditing(false)}>Hủy</Button>
          </div>
        </form>
      ) : (
        <p className={styles.noteText}>{note.content}</p>
      )}

      {!editing && note.tags.length > 0 && (
        <ul className={styles.chips} aria-label="Nhãn">
          {note.tags.map((tag, index) => (
            <li key={`${tag}-${index}`} className={styles.chipStatic}>{tag}</li>
          ))}
        </ul>
      )}

      {error && <p role="alert" className={styles.error}>{error}</p>}

      {!editing && (
        <div className={styles.actions}>
          {!converted && (
            <>
              <label className={styles.inlineLabel} htmlFor={selectId}>Đổi trạng thái</label>
              <select
                id={selectId}
                className={`${styles.select} ${styles.touch}`}
                value={note.triageState}
                disabled={busy}
                onChange={(event) => changeState(event.target.value as TriageState)}
              >
                {stateOptions.map((state) => (
                  <option key={state} value={state}>{STATE_LABEL[state]}</option>
                ))}
              </select>
            </>
          )}
          <Button variant="secondary" size="md" className={styles.touch} disabled={busy} onClick={startEdit}>Sửa</Button>
          {!converted && !archived && (
            <Button variant="secondary" size="md" className={styles.touch} disabled={busy} onClick={archive}>Lưu trữ</Button>
          )}
          {!converted && !archived && (
            <Button size="md" className={styles.touch} disabled={busy} onClick={() => onConvert(note)}>Chuyển thành việc</Button>
          )}
          {converted && (
            <Link className={`${styles.link} ${styles.touch}`} href={`/${role}/tasks`}>Mở việc của tôi</Link>
          )}
        </div>
      )}
    </article>
  )
}
