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
  // Only the newest first-page request may change the list; an answer for an earlier filter or a later refresh is dropped.
  const latest = useRef(0)
  const focusTicket = useRef<string | null>(null)
  const sectionRef = useRef<HTMLElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    const mine = ++latest.current
    setItems(null)
    setNextCursor(null)
    setListError(false)
    setMoreError(false)
    fetchJson<{ data: TicketPage }>(buildTicketsUrl(filter))
      .then((body) => {
        if (latest.current !== mine) return
        setItems(body.data.items)
        setNextCursor(body.data.nextCursor)
        setLoadedKey((key) => key + 1)
      })
      .catch(() => {
        if (latest.current === mine) setListError(true)
      })
  }, [filter, listKey])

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

  // After a 200 focus returns to the ticket's row when it is still in the list, else to the list heading.
  useEffect(() => {
    if (loadedKey === 0 || focusTicket.current === null) return
    const row = sectionRef.current?.querySelector<HTMLElement>(`[data-ticket-id="${focusTicket.current}"]`)
    focusTicket.current = null
    ;(row ?? headingRef.current)?.focus()
  }, [loadedKey])

  function changeFilter(patch: Partial<QueueFilter>) {
    setFilter((current) => ({ ...current, ...patch }))
  }

  // A clock filter forces the open status: the status control shows it and stays disabled, so no closed-plus-clock request is sent.
  function changeClock(sla: QueueFilter['sla']) {
    setFilter((current) => ({ ...current, sla, status: sla ? 'open' : current.status }))
  }

  function refreshAll() {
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

  const openDialog = (kind: ActionKind, ticket: CareTicket) => setDialog({ kind, ticket })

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
        {!listError && items !== null && items.length === 0 && !nextCursor && (
          <p className={styles.empty}>Chưa có phiếu nào với bộ lọc này.</p>
        )}
        {!listError && items !== null && items.length === 0 && nextCursor && (
          <p className={styles.empty}>Chưa thấy phiếu phù hợp trong phần đã quét.</p>
        )}
        {!listError && items !== null && items.length > 0 && (
          <ul className={styles.list}>
            {items.map((ticket) => (
              <TicketCard key={ticket.id} ticket={ticket} role={role} viewerId={viewerId} onAction={openDialog} />
            ))}
          </ul>
        )}
        {!listError && items !== null && nextCursor && (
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
          onClose={() => setDialog(null)}
          onRefused={refreshAll}
          onDone={(message) => {
            focusTicket.current = dialog.ticket.id
            setDialog(null)
            setNotice(message)
            refreshAll()
          }}
        />
      )}
    </div>
  )
}
