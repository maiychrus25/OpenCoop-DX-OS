// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import Link from 'next/link'
import React, { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { TRIAGE_STATES, type QuickNoteRole, type TriageState } from '@/domain/notes/quick-note-rules'
import { redirectToLogin } from '@/lib/api/redirect-to-login'
import { NoteCard, type QuickNoteItem } from './NoteCard'
import { NoteToTaskDialog } from './NoteToTaskDialog'
import { TagField } from './TagField'
import { CONTENT_MAX, EMPTY_LINE, PAGE_SIZE, STATE_LABEL, isContentValid, refusalMessage } from './quick-notes-format'
import styles from './quick-notes.module.css'

const LOAD_FAILED = 'Không thể tải ghi chú. Vui lòng thử lại sau.'
const SAVED = 'Đã lưu ghi chú.'
const CONVERTED = 'Đã chuyển thành việc của bạn.'

/** The list of one page: `state` only when a filter is chosen; the default view leaves archived notes out. */
const pageUrl = (state: string, offset: number): string => `/api/workspace/notes?${state ? `state=${state}&` : ''}limit=${PAGE_SIZE}&offset=${offset}`

/** Browser call on the notes API. A 401 leaves for login; the caller shows its own sentence for anything else. */
async function call(url: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(url, init)
  if (response.status === 401) redirectToLogin()
  return response
}

async function readPage(state: string, offset: number): Promise<QuickNoteItem[]> {
  const response = await call(pageUrl(state, offset))
  if (!response.ok) throw new Error(LOAD_FAILED)
  const body = await response.json()
  return body.data.notes as QuickNoteItem[]
}

/** The caller's private quick notes: capture at the top, the list with triage below, and "Chuyển thành việc" into their own tasks. */
export function QuickNotesPanel({ role }: { role: QuickNoteRole }) {
  const ids = useId()
  const [filter, setFilter] = useState<'' | TriageState>('')
  const [notes, setNotes] = useState<QuickNoteItem[] | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreError, setMoreError] = useState('')
  const [retryKey, setRetryKey] = useState(0)
  const latest = useRef(0)

  const [content, setContent] = useState('')
  const [tags, setTags] = useState<string[]>([])
  const [sending, setSending] = useState(false)
  const sendingRef = useRef(false)
  const [captureError, setCaptureError] = useState('')
  const captureRef = useRef<HTMLTextAreaElement>(null)

  const [notice, setNotice] = useState('')
  const [noticeLink, setNoticeLink] = useState(false)
  const [converting, setConverting] = useState<QuickNoteItem | null>(null)
  // After a task is made the opener button is gone: focus moves to the status line, once per success.
  const statusRef = useRef<HTMLParagraphElement>(null)
  const [doneTick, setDoneTick] = useState(0)

  useEffect(() => {
    if (doneTick > 0) statusRef.current?.focus()
  }, [doneTick])

  /** Reads the first page again; only the newest read may change the list. */
  const refresh = useCallback(async (state: string) => {
    const mine = ++latest.current
    try {
      const page = await readPage(state, 0)
      if (latest.current !== mine) return
      setNotes(page)
      setHasMore(page.length === PAGE_SIZE)
      setLoadError(false)
      setMoreError('')
    } catch {
      if (latest.current === mine) setLoadError(true)
    }
  }, [])

  useEffect(() => {
    setNotes(null)
    setNotice('')
    setNoticeLink(false)
    void refresh(filter)
  }, [filter, retryKey, refresh])

  /** Next page of the view on screen. An answer that arrives after the view changed (a filter, a refresh) is dropped. */
  async function loadMore() {
    if (!notes || loadingMore) return
    const mine = latest.current
    setLoadingMore(true)
    setMoreError('')
    try {
      const page = await readPage(filter, notes.length)
      if (latest.current !== mine) return
      setNotes((current) => [...(current ?? []), ...page])
      setHasMore(page.length === PAGE_SIZE)
    } catch {
      if (latest.current === mine) setMoreError(LOAD_FAILED)
    } finally {
      setLoadingMore(false)
    }
  }

  async function submitCapture() {
    if (sendingRef.current || !isContentValid(content)) return
    sendingRef.current = true
    setSending(true)
    setCaptureError('')
    setNotice('')
    setNoticeLink(false)
    try {
      const response = await call('/api/workspace/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: content.trim(), tags }),
      })
      if (!response.ok) {
        // The text and the labels stay in the box: a refused note is not lost.
        setCaptureError(await refusalMessage(response))
        return
      }
      setContent('')
      setTags([])
      setNotice(SAVED)
      captureRef.current?.focus()
      await refresh(filter)
    } catch {
      setCaptureError('Không thực hiện được. Vui lòng thử lại sau.')
    } finally {
      sendingRef.current = false
      setSending(false)
    }
  }

  const length = Array.from(content).length
  const tooLong = length > CONTENT_MAX

  return (
    <div className={styles.page}>
      <section className={styles.capture}>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void submitCapture()
          }}
        >
          <label className={styles.label} htmlFor={`${ids}-content`}>Ghi chú mới</label>
          <textarea
            id={`${ids}-content`}
            ref={captureRef}
            className={styles.textarea}
            rows={3}
            value={content}
            aria-invalid={tooLong}
            aria-describedby={`${ids}-counter ${ids}-scope`}
            onChange={(event) => setContent(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                event.preventDefault()
                void submitCapture()
              }
            }}
          />
          <div className={styles.captureFoot}>
            <span id={`${ids}-counter`} className={tooLong ? styles.error : styles.hint}>
              {tooLong ? `Ghi chú tối đa ${CONTENT_MAX} ký tự.` : `${length}/${CONTENT_MAX} ký tự`}
            </span>
          </div>
          <TagField tags={tags} onChange={setTags} />
          <p id={`${ids}-scope`} className={styles.hint}>
            Chỉ bạn xem được ghi chú. Nội dung đang gõ chỉ nằm trên trang này: rời trang là mất.
          </p>
          {captureError && <p role="alert" className={styles.error}>{captureError}</p>}
          <div className={styles.actions}>
            <Button type="submit" size="md" className={styles.touch} disabled={!isContentValid(content) || tooLong} isLoading={sending}>
              Lưu ghi chú
            </Button>
          </div>
        </form>
      </section>

      <section className={styles.list} aria-label="Danh sách ghi chú">
        <div className={styles.filters}>
          <label className={styles.label} htmlFor={`${ids}-filter`}>Trạng thái</label>
          <select id={`${ids}-filter`} className={`${styles.select} ${styles.touch}`} value={filter} onChange={(event) => setFilter(event.target.value as '' | TriageState)}>
            <option value="">Tất cả (trừ lưu trữ)</option>
            {TRIAGE_STATES.map((state) => (
              <option key={state} value={state}>{STATE_LABEL[state]}</option>
            ))}
          </select>
        </div>

        <p ref={statusRef} tabIndex={-1} role="status" className={styles.liveRegion}>
          {notice}
          {notice && noticeLink && (
            <>
              {' '}
              <Link className={styles.link} href={`/${role}/tasks`}>Mở việc của tôi</Link>
            </>
          )}
        </p>

        {loadError ? (
          <div className={styles.stateBox}>
            <p role="alert" className={styles.error}>{LOAD_FAILED}</p>
            <Button variant="secondary" size="md" className={styles.touch} onClick={() => setRetryKey((key) => key + 1)}>Thử lại</Button>
          </div>
        ) : notes === null ? (
          <p role="status" className={styles.empty}>Đang tải ghi chú...</p>
        ) : notes.length === 0 ? (
          <p className={styles.empty}>{EMPTY_LINE[filter || 'all']}</p>
        ) : (
          <ul className={styles.rows}>
            {notes.map((note) => (
              <li key={note.id}>
                <NoteCard
                  note={note}
                  role={role}
                  onChanged={(message) => {
                    // A note that is gone takes its card, and the sentence with it: the sentence goes to the status line.
                    if (message) {
                      setNotice(message)
                      setNoticeLink(false)
                    }
                    void refresh(filter)
                  }}
                  onConvert={setConverting}
                />
              </li>
            ))}
          </ul>
        )}

        {notes !== null && !loadError && hasMore && (
          <div className={styles.stateBox}>
            {moreError && <p role="alert" className={styles.error}>{moreError}</p>}
            <Button variant="secondary" size="md" className={styles.touch} isLoading={loadingMore} onClick={() => void loadMore()}>Xem thêm</Button>
          </div>
        )}
      </section>

      <NoteToTaskDialog
        note={converting}
        onClose={() => setConverting(null)}
        onDone={() => {
          setConverting(null)
          setNotice(CONVERTED)
          setNoticeLink(true)
          setDoneTick((tick) => tick + 1)
          void refresh(filter)
        }}
      />
    </div>
  )
}
