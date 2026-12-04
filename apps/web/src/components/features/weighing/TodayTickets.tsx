// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import kit from '@/components/features/farmer-web/kit.module.css'
import { ReauthDialog } from '@/components/features/ledger/ReauthDialog'
import { PENDING_TEXT, RESUMED_NOTICE, pendingProposalId, withdrawRequest } from '@/components/features/ledger/money-request'
import { discardDraft, draftKey, isReauthRequired, readDraft, signInAgain, sweepDrafts } from '@/components/features/ledger/reauth-draft'
import { localDay } from '@/domain/shared/local-day'
import { fetchJson, LOAD_FAILED_MESSAGE } from '@/lib/api/fetch-json'
import { money } from '@/lib/weighing/format'
import type { LeafTicket, LeafTicketPage } from '@/lib/weighing/types'
import styles from './weighing.module.css'

const REASON_MIN = 3
const REASON_MAX = 200
const kg = (value: number | string) => Number(value).toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

/** What the void's sign-in draft keeps: the reason typed in the dialog. */
interface VoidDraft { reason: string }

interface Props {
  /** Bumped after each saved or voided ticket, so the list reloads. */
  revision: number
}

export function TodayTickets({ revision }: Props) {
  const { data: session } = useSession()
  const userId = session?.user?.id ?? ''
  const [page, setPage] = useState<LeafTicketPage | null>(null)
  const [loadError, setLoadError] = useState('')
  const [voiding, setVoiding] = useState<LeafTicket | null>(null)
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState('')
  const [voidError, setVoidError] = useState('')
  const [busy, setBusy] = useState(false)
  const [resumed, setResumed] = useState(false)
  const [reauth, setReauth] = useState(false)
  /** Open requests sent in this view: ticket id to the request id the withdraw needs. */
  const [pending, setPending] = useState<Record<string, string>>({})
  const [withdrawing, setWithdrawing] = useState<string | null>(null)
  const [rowError, setRowError] = useState('')

  const load = () => fetchJson<LeafTicketPage>(`/api/leaf-tickets?date=${localDay(new Date())}`)
    .then(body => { setPage(body); setLoadError('') })
    .catch(() => setLoadError(LOAD_FAILED_MESSAGE))

  useEffect(() => { void load() }, [revision])

  // Back from the sign-in: reopen the void the person was in, with the reason it kept. Nothing is sent.
  useEffect(() => { if (userId) sweepDrafts(userId) }, [userId])
  useEffect(() => {
    if (!page || !userId) return
    for (const t of page.data) {
      const key = draftKey('void', userId, t.id)
      const draft = readDraft<VoidDraft>(key, userId)
      if (!draft) continue
      discardDraft(key)
      if (t.status !== 'VOIDED' && !t.settlement_id) {
        setVoiding(t)
        setReason(draft.reason)
        setReasonError('')
        setVoidError('')
        setResumed(true)
      }
      break
    }
  }, [page, userId])

  function openVoid(ticket: LeafTicket) {
    setVoiding(ticket)
    setReason('')
    setReasonError('')
    setVoidError('')
    setResumed(false)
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
    try {
      const res = await fetch(`/api/leaf-tickets/${voiding.id}/void`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: text }),
      })
      const body = await res.json().catch(() => ({}))
      if (isReauthRequired(res.status, body)) { setReauth(true); return }
      const proposalId = pendingProposalId(res.status, body)
      if (proposalId) {
        setPending(p => ({ ...p, [voiding.id]: proposalId }))
        setVoiding(null)
        return
      }
      if (!res.ok) { setVoidError(body?.error?.message || 'Không huỷ được phiếu. Vui lòng thử lại.'); return }
      setVoiding(null)
      void load()
    } catch {
      setVoidError('Lỗi kết nối máy chủ.')
    } finally {
      setBusy(false)
    }
  }

  function laterReauth() {
    if (voiding && userId) discardDraft(draftKey('void', userId, voiding.id))
    setReauth(false)
  }

  /** Keeps the reason, then signs in again; the page comes back to today's tickets. */
  async function signInFromReauth() {
    if (voiding) await signInAgain(draftKey('void', userId, voiding.id), userId, { reason } satisfies VoidDraft)
  }

  function forget(ticketId: string) {
    setPending(p => {
      const next = { ...p }
      delete next[ticketId]
      return next
    })
  }

  async function withdraw(ticketId: string, proposalId: string) {
    setWithdrawing(ticketId)
    setRowError('')
    const result = await withdrawRequest(proposalId)
    setWithdrawing(null)
    if (result.ok) { forget(ticketId); return }
    setRowError(result.message)
    // Already decided or lapsed: the request is no longer open, so the row shows the list's state again.
    if (result.settled) { forget(ticketId); void load() }
  }

  return (
    <section className={kit.pn} aria-labelledby="today-tickets-title">
      <div className={kit.ph}><h2 id="today-tickets-title">Phiếu hôm nay</h2></div>
      {loadError && <p role="alert" className={`${styles.error} ${styles.pad}`}>{loadError}</p>}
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
                      <span role="status" className={styles.pending}>{PENDING_TEXT}</span>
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

      <Modal isOpen={!!voiding} onClose={() => { if (!reauth) setVoiding(null) }} title="Huỷ phiếu cân" size="sm">
        <p>Phiếu {voiding?.ticket_no}. Phiếu đã huỷ không sửa lại được; cần lập phiếu mới.</p>
        {resumed && <p role="status" className={styles.pad}>{RESUMED_NOTICE}</p>}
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

      <ReauthDialog open={reauth} onLater={laterReauth} onSignIn={signInFromReauth} />
    </section>
  )
}
