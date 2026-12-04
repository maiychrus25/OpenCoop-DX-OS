// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import Link from 'next/link'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import kit from '@/components/features/farmer-web/kit.module.css'
import { fetchJson, LOAD_FAILED_MESSAGE } from '@/lib/api/fetch-json'
import { formatVnd } from '@/lib/ledger/money'
import type { SettlementDetail, SettlementLine, SettlementPeriod, SettlementTotals } from '@/lib/ledger/types'
import { dayMonthYear } from '@/lib/weighing/format'
import { ReauthDialog } from './ReauthDialog'
import { PENDING_TEXT, RESTORE_FAILED, RESUMED_NOTICE, UNKNOWN_ANSWER, isDoneAnswer, loadOpenRequests, omittedText, pendingProposalId, withdrawRequest } from './money-request'
import { discardDraft, draftKey, isReauthRequired, readDraft, signInAgain, sweepDrafts } from './reauth-draft'
import styles from './ledger.module.css'

const METHOD_LABELS: Record<'TRANSFER' | 'CASH', string> = { TRANSFER: 'Chuyển khoản', CASH: 'Tiền mặt' }
const kg = (value: number | string) => Number(value).toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const isZero = (vnd: string) => BigInt(vnd) === BigInt(0)

/** The sentence the manager confirms before closing (spec §4.5), with the numbers it is about. */
export function closeConfirmText(period: SettlementPeriod, totals: SettlementTotals): string {
  return `Chốt kỳ ${period.code}: ${totals.households} hộ, tổng thực lĩnh ${formatVnd(totals.payable_vnd)} đ. Sau khi chốt không sửa được phiếu cân và phiếu ứng trong kỳ.`
}

/** What the payout's sign-in draft keeps: the line and the two fields of the dialog. */
interface PayoutDraft { lineId: string; method: 'TRANSFER' | 'CASH'; ref: string }

interface Props {
  periodId: string
  /** Only the manager sees the close button; the accountant prepares and pays. */
  canClose: boolean
  /** Where the slip links go, e.g. "/manager". */
  basePath: string
  /** Read on the server (DXOS_TWO_PERSON_MONEY). Off: the page reads no request and shows no waiting line from the server. */
  twoPersonMoney?: boolean
}

/** A settlement period: the draft preview with its close, or the closed lines with their payouts. */
export function SettlementPeriodView({ periodId, canClose, basePath, twoPersonMoney = false }: Props) {
  const { data: session } = useSession()
  const userId = session?.user?.id ?? ''
  const closeKey = draftKey('close', userId, periodId)
  const payoutKey = draftKey('payout', userId, periodId)
  const [detail, setDetail] = useState<SettlementDetail | null>(null)
  const [loadError, setLoadError] = useState('')
  const [notice, setNotice] = useState('')
  const [reauth, setReauth] = useState<'close' | 'payout' | null>(null)

  const [closing, setClosing] = useState(false)
  const [closeTotals, setCloseTotals] = useState<SettlementTotals | null>(null)
  const [changed, setChanged] = useState(false)
  const [closeError, setCloseError] = useState('')
  const [closeBusy, setCloseBusy] = useState(false)
  const [closeResumed, setCloseResumed] = useState(false)

  const [paying, setPaying] = useState<SettlementLine | null>(null)
  const [method, setMethod] = useState<'TRANSFER' | 'CASH'>('TRANSFER')
  const [ref, setRef] = useState('')
  const [payError, setPayError] = useState('')
  const [payBusy, setPayBusy] = useState(false)
  const [payResumed, setPayResumed] = useState(false)
  /** Open payout requests sent in this view: line id to the request id the withdraw needs. */
  const [pendingLines, setPendingLines] = useState<Record<string, string>>({})
  const [withdrawingLine, setWithdrawingLine] = useState<string | null>(null)
  const [payMessage, setPayMessage] = useState('')
  const [restoreFailed, setRestoreFailed] = useState(false)
  const [omitted, setOmitted] = useState(0)
  /** Each read takes a number; a read whose number is no longer the newest, or that was overtaken by a local answer, is dropped. */
  const restoreSeq = useRef(0)

  const load = useCallback(() => fetchJson<{ data: SettlementDetail }>(`/api/settlements/${periodId}`)
    .then(body => { setDetail(body.data); setLoadError('') })
    .catch(() => setLoadError(LOAD_FAILED_MESSAGE)), [periodId])

  useEffect(() => { void load() }, [load])

  /** The waiting lines of this period come from the server: on load, after a withdraw and after a 409. A failed read keeps the lines as they are. */
  const restore = useCallback(() => {
    if (!twoPersonMoney) return Promise.resolve()
    const mine = ++restoreSeq.current
    return loadOpenRequests(['settlement.payout'])
      .then(({ requests, omitted: rest }) => {
        if (mine !== restoreSeq.current) return
        const byLine: Record<string, string> = {}
        for (const r of requests) if (r.payload.period_id === periodId && typeof r.payload.line_id === 'string') byLine[r.payload.line_id] = r.id
        setPendingLines(byLine)
        setOmitted(rest)
        setRestoreFailed(false)
      })
      .catch(() => { if (mine === restoreSeq.current) setRestoreFailed(true) })
  }, [periodId, twoPersonMoney])

  useEffect(() => { void restore() }, [restore])

  // Back from the sign-in: reopen the dialog the person was in, with the fields it kept. Nothing is sent.
  useEffect(() => { if (userId) sweepDrafts(userId) }, [userId])

  useEffect(() => {
    if (!detail || !userId) return
    const isClosed = detail.period.status === 'CLOSED'
    if (readDraft(closeKey, userId)) {
      discardDraft(closeKey)
      if (canClose && !isClosed) {
        setCloseTotals(detail.totals)
        setChanged(false)
        setCloseError('')
        setClosing(true)
        setCloseResumed(true)
      }
    }
    const payout = readDraft<PayoutDraft>(payoutKey, userId)
    if (payout) {
      discardDraft(payoutKey)
      const line = isClosed ? detail.lines.find(l => l.id === payout.lineId) : undefined
      // The same condition as the payout button: a line paid meanwhile, or with nothing to pay, reopens nothing.
      if (line && !line.paid_at && !isZero(line.payable_vnd)) {
        setPaying(line)
        setMethod(payout.method)
        setRef(payout.ref)
        setPayError('')
        setPayResumed(true)
      }
    }
  }, [detail, userId, canClose, closeKey, payoutKey])

  function openClose() {
    if (!detail) return
    setCloseTotals(detail.totals)
    setChanged(false)
    setCloseError('')
    setCloseResumed(false)
    setClosing(true)
  }

  /** Sends the numbers the dialog shows. Never called by itself: only the button calls it. */
  async function confirmClose() {
    if (!detail || !closeTotals) return
    setCloseBusy(true)
    setCloseError('')
    try {
      const res = await fetch(`/api/settlements/${periodId}/close`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expected_household_count: closeTotals.households, expected_payable_total_vnd: closeTotals.payable_vnd }),
      })
      const json = await res.json().catch(() => ({}))
      if (isReauthRequired(res.status, json)) { setReauth('close'); return }
      if (res.ok) {
        discardDraft(closeKey)
        setClosing(false)
        setNotice('Kỳ đã được chốt.')
        void load()
        return
      }
      if (json?.error?.code === 'PERIOD_CHANGED') {
        // The numbers moved after the dialog opened: show the new ones; the manager must confirm again.
        setCloseTotals(json.error.totals)
        setChanged(true)
        return
      }
      if (json?.error?.code === 'PERIOD_CLOSED') {
        setClosing(false)
        setNotice('Kỳ này đã được chốt trước đó.')
        void load()
        return
      }
      setCloseError(json?.error?.message || 'Không chốt được kỳ. Vui lòng thử lại.')
    } catch {
      setCloseError('Lỗi kết nối máy chủ.')
    } finally {
      setCloseBusy(false)
    }
  }

  function openPay(line: SettlementLine) {
    setPaying(line)
    setMethod('TRANSFER')
    setRef('')
    setPayError('')
    setPayResumed(false)
  }

  function laterReauth() {
    discardDraft(reauth === 'close' ? closeKey : payoutKey)
    setReauth(null)
  }

  /** Keeps what the open dialog holds, then signs in again; the page comes back to this period. */
  async function signInFromReauth() {
    if (reauth === 'close') await signInAgain(closeKey, userId, {})
    else if (paying?.id) await signInAgain(payoutKey, userId, { lineId: paying.id, method, ref } satisfies PayoutDraft)
  }

  function forgetLine(lineId: string) {
    setPendingLines(p => {
      const next = { ...p }
      delete next[lineId]
      return next
    })
  }

  async function withdrawPayout(lineId: string) {
    const proposalId = pendingLines[lineId]
    if (!proposalId) return
    restoreSeq.current++
    setWithdrawingLine(lineId)
    setPayMessage('')
    const result = await withdrawRequest(proposalId)
    setWithdrawingLine(null)
    if (result.ok) { forgetLine(lineId); void restore(); return }
    setPayMessage(result.message)
    // Already decided or lapsed: the request is no longer open, so the rows are read again.
    if (result.settled) { forgetLine(lineId); void load(); void restore() }
  }

  async function confirmPay() {
    if (!paying?.id) return
    const lineId = paying.id
    setPayBusy(true)
    setPayError('')
    try {
      const res = await fetch(`/api/settlements/${periodId}/lines/${lineId}/payout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method, ...(ref.trim() ? { ref: ref.trim() } : {}) }),
      })
      const json = await res.json().catch(() => ({}))
      if (isReauthRequired(res.status, json)) { setReauth('payout'); return }
      const proposalId = pendingProposalId(res.status, json)
      if (proposalId) {
        // Two-person mode: nothing is paid yet, the row waits for the second person.
        discardDraft(payoutKey)
        restoreSeq.current++
        setPendingLines(p => ({ ...p, [lineId]: proposalId }))
        setPayMessage('')
        setPaying(null)
        return
      }
      // A 2xx that is neither "sent" nor "done" is not shown as done: the period and the waiting lines are read again.
      if (res.ok && !isDoneAnswer(res.status, json)) {
        discardDraft(payoutKey)
        setPaying(null)
        setPayMessage(UNKNOWN_ANSWER)
        void load()
        void restore()
        return
      }
      if (!res.ok) {
        setPayError(json?.error?.message || 'Không ghi được chi trả.')
        // 409: a request is already open or the line was paid: the waiting lines may have changed.
        if (res.status === 409) void restore()
        return
      }
      discardDraft(payoutKey)
      setPaying(null)
      setPayMessage('')
      setNotice('Đã ghi chi trả.')
      void load()
    } catch {
      setPayError('Lỗi kết nối máy chủ.')
    } finally {
      setPayBusy(false)
    }
  }

  if (loadError) return <p role="alert" className={styles.error}>{loadError}</p>
  if (!detail) return <p className={kit.muted}>Đang tải kỳ quyết toán...</p>

  const { period, lines, totals } = detail
  const closed = period.status === 'CLOSED'

  return (
    <>
      <section className={kit.pn} aria-labelledby="period-title">
        <div className={kit.ph}>
          <h2 id="period-title">{period.code}</h2>
          <span className={kit.tag}>{closed ? 'Đã chốt' : 'Nháp'}</span>
          {!closed && canClose && <Button size="sm" onClick={openClose}>Chốt kỳ</Button>}
        </div>
        <p className={`${kit.muted} ${styles.pad}`}>
          Từ {dayMonthYear(period.date_from)} đến {dayMonthYear(period.date_to)}
          {closed && period.closed_by_name ? ` · Chốt bởi ${period.closed_by_name}` : ''}
        </p>
        {notice && <p role="status" className={`${styles.status} ${styles.pad}`}>{notice}</p>}
        {restoreFailed && <p className={`${styles.error} ${styles.pad}`}>{RESTORE_FAILED}</p>}
        {omitted > 0 && <p className={`${kit.muted} ${styles.pad}`}>{omittedText(omitted)}</p>}
        {payMessage && <p role="alert" className={`${styles.error} ${styles.pad}`}>{payMessage}</p>}

        {lines.length === 0 ? (
          <p className={`${kit.muted} ${styles.pad}`}>Kỳ này chưa có phiếu cân hay phiếu ứng nào.</p>
        ) : (
          <div className={styles.tableScroll}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Hộ</th><th>Kg búp</th><th>Tiền búp</th><th>Vật tư</th><th>Nợ kỳ trước</th><th>Thực lĩnh</th><th>Nợ chuyển</th>
                  {closed && <th>Trả tiền</th>}
                  {closed && <th aria-label="Thao tác" />}
                </tr>
              </thead>
              <tbody>
                {lines.map(line => {
                  const lineId = line.id
                  return (
                    <tr key={line.household_id}>
                      <td>{line.household_name}</td>
                      <td>{kg(line.leaf_net_kg)}</td>
                      <td>{formatVnd(line.leaf_amount_vnd)} đ</td>
                      <td>{formatVnd(line.advances_vnd)} đ</td>
                      <td>{formatVnd(line.debt_in_vnd)} đ</td>
                      <td><strong>{formatVnd(line.payable_vnd)} đ</strong></td>
                      <td>{formatVnd(line.debt_out_vnd)} đ</td>
                      {closed && (
                        <td>
                          {isZero(line.payable_vnd) ? 'Không có khoản chi trả'
                            : line.paid_at ? `Đã trả · ${line.payment_method ? METHOD_LABELS[line.payment_method] : ''}${line.payment_ref ? ` · ${line.payment_ref}` : ''}`
                            : 'Chưa trả'}
                        </td>
                      )}
                      {closed && (
                        <td className={styles.rowActions}>
                          {line.id && <Link href={`${basePath}/settlements/${periodId}/slip/${line.id}`} className={styles.link}>Phiếu</Link>}
                          {lineId && !isZero(line.payable_vnd) && !line.paid_at && (
                            pendingLines[lineId] ? (
                              <span className={styles.pendingBox}>
                                <span className={styles.pending}>{PENDING_TEXT}</span>
                                <Button size="sm" variant="secondary" aria-label={`Rút yêu cầu chi trả ${line.household_name}`} isLoading={withdrawingLine === lineId} onClick={() => withdrawPayout(lineId)}>Rút yêu cầu</Button>
                              </span>
                            ) : (
                              <Button size="sm" variant="secondary" aria-label={`Ghi đã trả ${line.household_name}`} onClick={() => openPay(line)}>Ghi đã trả</Button>
                            )
                          )}
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr>
                  <th>Tổng ({totals.households} hộ)</th><th /><th>{formatVnd(totals.leaf_amount_vnd)} đ</th><th>{formatVnd(totals.advances_vnd)} đ</th><th />
                  <th>{formatVnd(totals.payable_vnd)} đ</th><th>{formatVnd(totals.debt_out_vnd)} đ</th>
                  {closed && <th />}{closed && <th />}
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        {!closed && <p className={`${styles.pad} ${kit.muted}`}>Chờ trưởng HTX chốt</p>}
      </section>

      <Modal isOpen={closing} onClose={() => { if (!reauth) setClosing(false) }} title="Xác nhận chốt kỳ" size="sm">
        {closeTotals && <p>{closeConfirmText(period, closeTotals)}</p>}
        {closeResumed && <p role="status" className={styles.status}>{RESUMED_NOTICE}</p>}
        {changed && <p role="alert" className={styles.error}>Số liệu đã thay đổi sau khi bạn mở hộp xác nhận. Kiểm tra số mới rồi xác nhận lại.</p>}
        {closeError && <p role="alert" className={styles.error}>{closeError}</p>}
        <div className={styles.actions}>
          <Button variant="secondary" onClick={() => setClosing(false)}>Hủy</Button>
          <Button isLoading={closeBusy} onClick={confirmClose}>Xác nhận chốt kỳ</Button>
        </div>
      </Modal>

      <Modal isOpen={!!paying} onClose={() => { if (!reauth) setPaying(null) }} title="Ghi đã trả" size="sm">
        <p>{paying?.household_name}: {paying ? formatVnd(paying.payable_vnd) : ''} đ</p>
        {payResumed && <p role="status" className={styles.status}>{RESUMED_NOTICE}</p>}
        <div className={styles.formGrid}>
          <label className={kit.fl}>
            Hình thức
            <select className={kit.inp} value={method} onChange={e => setMethod(e.target.value as 'TRANSFER' | 'CASH')}>
              <option value="TRANSFER">{METHOD_LABELS.TRANSFER}</option>
              <option value="CASH">{METHOD_LABELS.CASH}</option>
            </select>
          </label>
          <label className={kit.fl}>
            Mã tham chiếu (tuỳ chọn)
            <input className={kit.inp} maxLength={100} value={ref} onChange={e => setRef(e.target.value)} />
          </label>
        </div>
        {payError && <p role="alert" className={styles.error}>{payError}</p>}
        <div className={styles.actions}>
          <Button variant="secondary" onClick={() => setPaying(null)}>Hủy</Button>
          <Button isLoading={payBusy} onClick={confirmPay}>Ghi đã trả</Button>
        </div>
      </Modal>

      <ReauthDialog open={reauth !== null} onLater={laterReauth} onSignIn={signInFromReauth} />
    </>
  )
}
