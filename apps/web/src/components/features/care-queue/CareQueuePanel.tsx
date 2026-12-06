// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import kit from '@/components/features/farmer-web/kit.module.css'
import { fetchJson, LOAD_FAILED_MESSAGE } from '@/lib/api/fetch-json'
import { buildTicketsUrl, EMPTY_FILTER, TOPIC_LABEL, TOPIC_ORDER, type QueueFilter } from './care-queue-format'
import { TicketActionDialog } from './TicketActionDialog'
import { TicketCard, type ActionKind } from './TicketCard'
import { TicketSummaryStrip } from './TicketSummaryStrip'
import styles from './care-queue.module.css'
import type { CareTicket, TicketPage, TicketSummary } from './types'

interface Props {
  role: 'manager' | 'officer'
  viewerId: string
}

/** A refresh re-reads at most this many pages to get back the tickets on screen; past it the "Xem thêm" button stays. */
export const MAX_REREAD_PAGES = 10

/** The care queue of the signed-in manager or officer: the summary, the filtered list and the pause, resume and reopen dialogs. Nothing is kept in the browser. */
export function CareQueuePanel({ role, viewerId }: Props) {
  const [filter, setFilter] = useState<QueueFilter>(EMPTY_FILTER)
  const [items, setItems] = useState<CareTicket[] | null>(null)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [listError, setListError] = useState(false)
  const [moreError, setMoreError] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [summary, setSummary] = useState<TicketSummary | null>(null)
  const [summaryError, setSummaryError] = useState(false)
  const [listKey, setListKey] = useState(0)
  const [summaryKey, setSummaryKey] = useState(0)
  const [loadedKey, setLoadedKey] = useState(0)
  const [dialog, setDialog] = useState<{ kind: ActionKind; ticket: CareTicket } | null>(null)
  const [notice, setNotice] = useState('')
  // Only the newest list request may change the list; an answer for an earlier filter, refresh or page is dropped.
  const latest = useRef(0)
  // How many tickets a refresh must get back: the ones on screen. Zero after a filter change, so the first page only.
  const wanted = useRef(0)
  const shown = useRef<CareTicket[] | null>(null)
  shown.current = items
  const focusAfterRead = useRef<string | null>(null)
  const focusAfterClose = useRef<string | null>(null)
  const sectionRef = useRef<HTMLElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    const mine = ++latest.current
    const want = wanted.current
    wanted.current = 0
    setListError(false)
    setMoreError(false)
    readPages(filter, want, mine)
      .then((page) => {
        if (!page) return
        setItems(page.items)
        setNextCursor(page.nextCursor)
        setLoadedKey((key) => key + 1)
      })
      .catch(() => {
        if (latest.current !== mine) return
        // A failed re-read after a 200 must not leave its focus target for a later read to take.
        focusAfterRead.current = null
        setListError(true)
      })
  }, [filter, listKey])

  /** Reads the first page, then follows the cursor until `want` tickets are back or the cursor ends (at most MAX_REREAD_PAGES pages). */
  async function readPages(current: QueueFilter, want: number, mine: number): Promise<{ items: CareTicket[]; nextCursor: string | null } | null> {
    let body = await fetchJson<{ data: TicketPage }>(buildTicketsUrl(current))
    if (latest.current !== mine) return null
    let all = body.data.items
    let cursor = body.data.nextCursor
    for (let pages = 1; cursor && all.length < want && pages < MAX_REREAD_PAGES; pages++) {
      body = await fetchJson<{ data: TicketPage }>(buildTicketsUrl(current, cursor))
      if (latest.current !== mine) return null
      all = [...all, ...body.data.items]
      cursor = body.data.nextCursor
    }
    return { items: all, nextCursor: cursor }
  }

  useEffect(() => {
    let active = true
    fetchJson<{ data: TicketSummary }>('/api/care/tickets/summary')
      .then((body) => {
        if (!active) return
        setSummary(body.data)
        setSummaryError(false)
      })
      .catch(() => {
        if (active) setSummaryError(true)
      })
    return () => {
      active = false
    }
  }, [summaryKey])

  // After a 200 focus goes to the ticket's row when it is still listed, else to the list heading.
  useEffect(() => {
    if (loadedKey === 0 || focusAfterRead.current === null) return
    focusRowOrHeading(focusAfterRead.current)
    focusAfterRead.current = null
  }, [loadedKey])

  // After a dialog closes without a request (Hủy, Escape) focus goes to the ticket's row, else the heading; never to the body.
  useEffect(() => {
    if (dialog !== null || focusAfterClose.current === null) return
    const id = focusAfterClose.current
    focusAfterClose.current = null
    // Waits for the dialog's focus trap to hand focus back. If that put focus on a live element (the opener), it stays there;
    // only when focus fell to the body (the opener was removed) does it move to the row, else the heading.
    const timer = setTimeout(() => {
      const focused = document.activeElement
      if (focused === null || focused === document.body || !focused.isConnected) focusRowOrHeading(id)
    }, 0)
    return () => clearTimeout(timer)
  }, [dialog])

  function focusRowOrHeading(id: string) {
    const row = sectionRef.current?.querySelector<HTMLElement>(`[data-ticket-id="${id}"]`)
    ;(row ?? headingRef.current)?.focus()
  }

  // A new filter clears the list and the status line: the old answer is no longer the answer to what is shown.
  function changeFilter(patch: Partial<QueueFilter>) {
    focusAfterRead.current = null
    setItems(null)
    setNotice('')
    wanted.current = 0
    setFilter((current) => ({ ...current, ...patch }))
  }

  // A clock filter forces the open status: the status control shows it and stays disabled, so no closed-plus-clock request is sent.
  function changeClock(sla: QueueFilter['sla']) {
    changeFilter({ sla, status: sla ? 'open' : filter.status })
  }

  // A refresh keeps the list on screen until the answer arrives, and re-reads as many tickets as were shown.
  function refreshAll() {
    wanted.current = shown.current?.length ?? 0
    setListKey((key) => key + 1)
    setSummaryKey((key) => key + 1)
  }

  async function loadMore() {
    if (!nextCursor || loadingMore) return
    const mine = latest.current
    setLoadingMore(true)
    setMoreError(false)
    try {
      const body = await fetchJson<{ data: TicketPage }>(buildTicketsUrl(filter, nextCursor))
      if (latest.current !== mine) return
      setItems((current) => [...(current ?? []), ...body.data.items])
      setNextCursor(body.data.nextCursor)
    } catch {
      if (latest.current === mine) setMoreError(true)
    } finally {
      setLoadingMore(false)
    }
  }

  const openDialog = (kind: ActionKind, ticket: CareTicket) => {
    setNotice('')
    setDialog({ kind, ticket })
  }

  const isEmpty = items !== null && items.length === 0

  return (
    <div className={styles.stack}>
      <TicketSummaryStrip summary={summary} error={summaryError} onRetry={() => setSummaryKey((key) => key + 1)} />

      <section ref={sectionRef} className={styles.section} aria-labelledby="care-queue-list-title">
        <h2 ref={headingRef} tabIndex={-1} id="care-queue-list-title" className={styles.sectionTitle}>Phiếu chăm sóc</h2>

        <div className={styles.filters}>
          <label className={kit.fl}>
            Trạng thái
            <select className={kit.inp} value={filter.status} disabled={filter.sla !== ''} onChange={(e) => changeFilter({ status: e.target.value as 'open' | 'closed' })}>
              <option value="open">Đang mở</option>
              <option value="closed">Đã đóng</option>
            </select>
          </label>
          <label className={kit.fl}>
            Hạn
            <select className={kit.inp} value={filter.sla} onChange={(e) => changeClock(e.target.value as QueueFilter['sla'])}>
              <option value="">Tất cả</option>
              <option value="warning">Sắp quá hạn</option>
              <option value="breached">Quá hạn</option>
            </select>
          </label>
          <label className={kit.fl}>
            Chủ đề
            <select className={kit.inp} value={filter.topic} onChange={(e) => changeFilter({ topic: e.target.value as QueueFilter['topic'] })}>
              <option value="">Tất cả</option>
              {TOPIC_ORDER.map((topic) => (
                <option key={topic} value={topic}>{TOPIC_LABEL[topic]}</option>
              ))}
            </select>
          </label>
          <label className={styles.mine}>
            <input type="checkbox" checked={filter.mine} onChange={(e) => changeFilter({ mine: e.target.checked })} />
            Chỉ phiếu của tôi
          </label>
        </div>
        {filter.sla !== '' && <p className={styles.hint}>Lọc theo hạn chỉ xem phiếu đang mở, nên trạng thái đặt thành Đang mở.</p>}

        <p role="status" className={styles.status}>{notice}</p>

        {listError && (
          <div className={styles.stateBox}>
            <p role="alert" className={styles.error}>{LOAD_FAILED_MESSAGE}</p>
            <Button variant="secondary" size="sm" onClick={refreshAll}>Thử lại</Button>
          </div>
        )}
        {!listError && items === null && <p role="status" className={styles.status}>Đang tải phiếu...</p>}
        {!listError && isEmpty && !nextCursor && <p className={styles.empty}>Chưa có phiếu nào với bộ lọc này.</p>}
        {!listError && isEmpty && nextCursor && <p className={styles.empty}>Chưa thấy phiếu phù hợp trong phần đã quét.</p>}
        {items !== null && items.length > 0 && (
          <ul className={styles.list}>
            {items.map((ticket) => (
              <TicketCard key={ticket.id} ticket={ticket} role={role} viewerId={viewerId} onAction={openDialog} />
            ))}
          </ul>
        )}
        {items !== null && nextCursor && (
          <div className={styles.stateBox}>
            <Button variant="secondary" size="sm" isLoading={loadingMore} onClick={loadMore}>Xem thêm</Button>
            {moreError && <p role="alert" className={styles.error}>{LOAD_FAILED_MESSAGE}</p>}
          </div>
        )}
      </section>

      {dialog && (
        <TicketActionDialog
          kind={dialog.kind}
          ticket={dialog.ticket}
          onClose={() => {
            focusAfterClose.current = dialog.ticket.id
            setDialog(null)
          }}
          onRefused={refreshAll}
          onDone={(message) => {
            focusAfterRead.current = dialog.ticket.id
            setDialog(null)
            setNotice(message)
            refreshAll()
          }}
        />
      )}
    </div>
  )
}
