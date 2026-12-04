// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import kit from '@/components/features/farmer-web/kit.module.css'
import { PENDING_TEXT, RESTORE_FAILED, UNKNOWN_ANSWER, isDoneAnswer, loadOpenRequests, omittedText, pendingProposalId, withdrawRequest } from '@/components/features/ledger/money-request'
import { localDay } from '@/domain/shared/local-day'
import { fetchJson, LOAD_FAILED_MESSAGE } from '@/lib/api/fetch-json'
import { money } from '@/lib/weighing/format'
import type { LeafTicket, LeafTicketPage } from '@/lib/weighing/types'
import styles from './weighing.module.css'

const REASON_MIN = 3
const REASON_MAX = 200
const kg = (value: number | string) => Number(value).toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

interface Props {
  /** Bumped after each saved or voided ticket, so the list reloads. */
  revision: number
  /** Read on the server (DXOS_TWO_PERSON_MONEY). Off: the screen reads no request and shows no waiting row from the server. */
  twoPersonMoney?: boolean
}

export function TodayTickets({ revision, twoPersonMoney = false }: Props) {
  const [page, setPage] = useState<LeafTicketPage | null>(null)
  const [loadError, setLoadError] = useState('')
  const [voiding, setVoiding] = useState<LeafTicket | null>(null)
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState('')
  const [voidError, setVoidError] = useState('')
  const [busy, setBusy] = useState(false)
  /** Open void requests of the signed-in person: ticket id to the request id the withdraw needs. Read from the server. */
  const [pending, setPending] = useState<Record<string, string>>({})
  const [restoreFailed, setRestoreFailed] = useState(false)
  const [omitted, setOmitted] = useState(0)
  const [withdrawing, setWithdrawing] = useState<string | null>(null)
  const [rowError, setRowError] = useState('')
  /** Each read takes a number; a read whose number is no longer the newest, or that was overtaken by a local answer, is dropped. */
  const restoreSeq = useRef(0)

  const load = () => fetchJson<LeafTicketPage>(`/api/leaf-tickets?date=${localDay(new Date())}`)
    .then(body => { setPage(body); setLoadError('') })
    .catch(() => setLoadError(LOAD_FAILED_MESSAGE))

  /** The waiting rows come from the server on load, after a withdraw and after a 409. A failed read keeps the rows as they are. */
  const restore = useCallback(() => {
    if (!twoPersonMoney) return Promise.resolve()
    const mine = ++restoreSeq.current
    return loadOpenRequests(['ticket.void'])
      .then(({ requests, omitted: rest }) => {
        if (mine !== restoreSeq.current) return
        const byTicket: Record<string, string> = {}
        for (const r of requests) if (typeof r.payload.ticket_id === 'string') byTicket[r.payload.ticket_id] = r.id
        setPending(byTicket)
        setOmitted(rest)
        setRestoreFailed(false)
      })
      .catch(() => { if (mine === restoreSeq.current) setRestoreFailed(true) })
  }, [twoPersonMoney])

  useEffect(() => { void load() }, [revision])
  useEffect(() => { void restore() }, [restore])

  function openVoid(ticket: LeafTicket) {
    setVoiding(ticket)
    setReason('')
    setReasonError('')
    setVoidError('')
  }

  async function confirmVoid() {
    if (!voiding) return
    const text = reason.trim()
    if (text.length < REASON_MIN || text.length > REASON_MAX) {
      setReasonError(`Nhập lý do huỷ từ ${REASON_MIN} đến ${REASON_MAX} ký tự.`)
      return
    }
    setBusy(true)
    setVoidError('')
    setRowError('')
    try {
      const res = await fetch(`/api/leaf-tickets/${voiding.id}/void`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: text }),
      })
      const body = await res.json().catch(() => ({}))
      const proposalId = pendingProposalId(res.status, body)
      if (proposalId) {
        restoreSeq.current++
        setPending(p => ({ ...p, [voiding.id]: proposalId }))
        setVoiding(null)
        return
      }
      // A 2xx that is neither "sent" nor "done" is not shown as done: the list and the waiting rows are read again.
      if (res.ok && !isDoneAnswer(res.status, body)) {
        setVoiding(null)
        setRowError(UNKNOWN_ANSWER)
        void load()
        void restore()
        return
      }
      if (!res.ok) {
        setVoidError(body?.error?.message || 'Không huỷ được phiếu. Vui lòng thử lại.')
        // 409: a request is already open or was decided: the waiting rows may have changed.
        if (res.status === 409) void restore()
        return
      }
      setVoiding(null)
      void load()
    } catch {
      setVoidError('Lỗi kết nối máy chủ.')
    } finally {
      setBusy(false)
    }
  }

  function forget(ticketId: string) {
    setPending(p => {
      const next = { ...p }
      delete next[ticketId]
      return next
    })
  }

  async function withdraw(ticketId: string, proposalId: string) {
    restoreSeq.current++
    setWithdrawing(ticketId)
    setRowError('')
    const result = await withdrawRequest(proposalId)
    setWithdrawing(null)
    if (result.ok) {
      forget(ticketId)
      void restore()
      return
    }
    setRowError(result.message)
    // Already decided or lapsed: the request is no longer open, so the rows are read again.
    if (result.settled) {
      forget(ticketId)
      void restore()
      void load()
    }
  }

  return (
    <section className={kit.pn} aria-labelledby="today-tickets-title">
      <div className={kit.ph}><h2 id="today-tickets-title">Phiếu hôm nay</h2></div>
      {loadError && <p role="alert" className={`${styles.error} ${styles.pad}`}>{loadError}</p>}
      {restoreFailed && <p className={`${styles.error} ${styles.pad}`}>{RESTORE_FAILED}</p>}
      {omitted > 0 && <p className={`${kit.muted} ${styles.pad}`}>{omittedText(omitted)}</p>}
      {page && (
        <>
          <dl className={`${styles.totals} ${styles.pad}`}>
            <div><dt>Tổng kg tịnh</dt><dd>{kg(page.totals.net_kg)} kg</dd></div>
            <div><dt>Thành tiền</dt><dd>{money(page.totals.amount_vnd)} đ</dd></div>
          </dl>
          {page.data.length === 0 && <p className={`${kit.muted} ${styles.pad}`}>Chưa có phiếu nào hôm nay.</p>}
          <ul className={kit.list}>
            {page.data.map(t => (
              <li key={t.id} className={styles.ticketRow}>
                <div className={styles.grow}>
                  <strong>{t.ticket_no}</strong>
                  <span className={kit.muted}>{t.household_name} · {t.parcel_code} · {t.grade_name}</span>
                  <span>{kg(t.net_kg)} kg · {money(t.amount_vnd)} đ</span>
                </div>
                {t.status === 'VOIDED' ? <span className={kit.tag}>Đã huỷ</span>
                  : pending[t.id] ? (
                    <span className={styles.pendingBox}>
                      <span className={styles.pending}>{PENDING_TEXT}</span>
                      <Button
                        size="sm"
                        variant="secondary"
                        aria-label={`Rút yêu cầu huỷ phiếu ${t.ticket_no}`}
                        isLoading={withdrawing === t.id}
                        onClick={() => withdraw(t.id, pending[t.id])}
                      >Rút yêu cầu</Button>
                    </span>
                  )
                  : !t.settlement_id && (
                    <Button size="sm" variant="secondary" aria-label={`Huỷ phiếu ${t.ticket_no}`} onClick={() => openVoid(t)}>Huỷ phiếu</Button>
                  )}
              </li>
            ))}
          </ul>
          {rowError && <p role="alert" className={`${styles.error} ${styles.pad}`}>{rowError}</p>}
        </>
      )}

      <Modal isOpen={!!voiding} onClose={() => setVoiding(null)} title="Huỷ phiếu cân" size="sm">
        <p>Phiếu {voiding?.ticket_no}. Phiếu đã huỷ không sửa lại được; cần lập phiếu mới.</p>
        <label className={kit.fl}>
          Lý do huỷ
          <textarea className={kit.inp} rows={3} maxLength={REASON_MAX} value={reason} onChange={e => setReason(e.target.value)} aria-invalid={!!reasonError} />
        </label>
        {reasonError && <p role="alert" className={styles.error}>{reasonError}</p>}
        {voidError && <p role="alert" className={styles.error}>{voidError}</p>}
        <div className={styles.modalActions}>
          <Button variant="secondary" onClick={() => setVoiding(null)}>Hủy</Button>
          <Button variant="danger" isLoading={busy} onClick={confirmVoid}>Xác nhận huỷ</Button>
        </div>
      </Modal>
    </section>
  )
}
