// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import Link from 'next/link'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import kit from '@/components/features/farmer-web/kit.module.css'
import { fetchJson, LOAD_FAILED_MESSAGE } from '@/lib/api/fetch-json'
import { CHANNEL_LABEL, KIND_LABEL, STATUS_LABEL } from './care-format'
import styles from './care.module.css'
import {
  CARE_PROOF_MAX_LENGTH,
  CARE_PROOF_MIN_LENGTH,
  CARE_REPLY_MAX_LENGTH,
  type CareDetail,
  type CareMessage,
  type CareRole,
  type CareStatus,
  type CareSummaryParts,
  type CareTicket,
} from './types'

const POLL_INTERVAL_MS = 10_000
const CONFLICT_MESSAGE = 'Phiên vừa được người khác tiếp nhận'
const NOT_YOURS_MESSAGE = 'Phiên đang do người khác tiếp nhận'
const REASSIGN_CONFIRM = 'Phiên đang do người khác tiếp nhận. Bạn nhận lại?'
const ACTION_FAILED_MESSAGE = 'Không thực hiện được. Vui lòng thử lại.'
const STATE_CHANGED_MESSAGE = 'Trạng thái phiên vừa thay đổi. Hội thoại đã được tải lại.'
const PROOF_LENGTH_MESSAGE = `Cách đã xử lý phải từ ${CARE_PROOF_MIN_LENGTH} đến ${CARE_PROOF_MAX_LENGTH} ký tự. Sửa nội dung rồi thử lại.`
/** Refusals of the close route with a live ticket, one sentence per code; any other code shows ACTION_FAILED_MESSAGE. */
const PROOF_REFUSAL: Record<string, string> = {
  EVIDENCE_REQUIRED: PROOF_LENGTH_MESSAGE,
  TICKET_NO_OWNER: 'Phiếu này chưa có người phụ trách. Nhờ quản lý nhận phiên rồi mới đóng.',
  OPEN_ACCEPTANCE_TASK: 'Còn việc của phiếu này đang chờ nghiệm thu. Hãy nghiệm thu hoặc từ chối việc đó trước.',
  care_session_not_yours: NOT_YOURS_MESSAGE,
  care_session_transition: STATE_CHANGED_MESSAGE,
}
const CLOSE_KIND_LABEL: Record<NonNullable<CareTicket['closeKind']>, string> = {
  resolved: 'đã giải quyết',
  released: 'đã trả lại cho AI',
  source_closed: 'đã đóng theo hội thoại',
}

/** The one line about the care ticket above the actions; null when the conversation has no ticket. */
function ticketLine(ticket: CareTicket): string {
  if (ticket.status === 'closed') return `Phiếu chăm sóc: ${(ticket.closeKind && CLOSE_KIND_LABEL[ticket.closeKind]) || 'đã đóng'}`
  const extras = [
    ticket.pausedAt ? 'đang tạm dừng' : '',
    ticket.reopenCount > 0 ? `đã mở lại ${ticket.reopenCount} lần` : '',
  ].filter(Boolean)
  return ['Phiếu chăm sóc: đang mở', ...extras].join(' · ')
}

const SENDER_LABEL: Record<CareRole, string> = { user: 'Khách', assistant: 'AI', staff: 'Cán bộ' }
const BUBBLE_CLASS: Record<CareRole, string> = {
  user: styles.bubbleCustomer,
  assistant: styles.bubbleAi,
  staff: styles.bubbleStaff,
}
const PILL_CLASS: Record<CareStatus, string> = {
  open: styles.pillOpen,
  handed_off: styles.pillHandedOff,
  closed: styles.pillClosed,
}
const SUMMARY_FIELDS: [keyof CareSummaryParts, string][] = [
  ['chu_de', 'Chủ đề chính'],
  ['yeu_cau', 'Yêu cầu'],
  ['trang_thai', 'Trạng thái'],
  ['viec_can_lam', 'Việc cần làm'],
]

type Busy = 'takeover' | 'release' | 'close' | 'send' | null

interface Props {
  id: string
  basePath: string
  /** The caller's role, from the server page: only a manager may take a session back from another staff member. */
  role: 'manager' | 'officer'
  /** The signed-in user's id: a closed conversation's live ticket may be closed only by a manager or its owner. */
  viewerId: string
}

/** One customer conversation: the thread, the four-part summary, takeover / give-back / close and staff replies. */
export function ConversationDetailPanel({ id, basePath, role, viewerId }: Props) {
  const [detail, setDetail] = useState<CareDetail | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [busy, setBusy] = useState<Busy>(null)
  const [actionError, setActionError] = useState('')
  const [reply, setReply] = useState('')
  const replyRef = useRef<HTMLTextAreaElement>(null)
  const threadRef = useRef<HTMLDivElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  // The closing proof is staff-typed free text: it lives in this state only (never storage, never the console).
  const [proofOpen, setProofOpen] = useState(false)
  const [proofText, setProofText] = useState('')
  const [proofError, setProofError] = useState('')
  const [proofBusy, setProofBusy] = useState(false)
  const proofGuard = useRef(false)
  const proofRef = useRef<HTMLTextAreaElement>(null)

  /** Refreshes the thread. Returns false when the read failed; the last good copy stays on screen. */
  const refresh = useCallback(async (): Promise<boolean> => {
    try {
      const body = await fetchJson<{ data: CareDetail }>(`/api/agent/conversations/${id}`)
      setDetail(body.data)
      setLoadError(false)
      return true
    } catch {
      return false
    }
  }, [id])

  useEffect(() => {
    refresh().then((ok) => {
      if (!ok) setLoadError(true)
    })
    const poll = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    const timer = window.setInterval(poll, POLL_INTERVAL_MS)
    document.addEventListener('visibilitychange', poll)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', poll)
    }
  }, [refresh])

  useEffect(() => {
    const thread = threadRef.current
    if (thread) thread.scrollTop = thread.scrollHeight
  }, [detail?.messages.length])

  /** A POST on the conversation. True when it went through; 409 means someone else changed the session. */
  async function post(path: string, body?: { text: string }): Promise<boolean> {
    const init: RequestInit = body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : { method: 'POST' }
    const response = await fetch(path, init)
    if (response.status === 409) {
      const json = await response.json().catch(() => null)
      toast.error(json?.error?.code === 'care_session_not_yours' ? NOT_YOURS_MESSAGE : CONFLICT_MESSAGE)
      await refresh()
      return false
    }
    if (!response.ok) {
      const json = await response.json().catch(() => null)
      setActionError(json?.error?.message || ACTION_FAILED_MESSAGE)
      return false
    }
    await refresh()
    return true
  }

  async function runAction(kind: 'takeover' | 'release' | 'close') {
    setBusy(kind)
    setActionError('')
    try {
      await post(`/api/agent/conversations/${id}/${kind}`)
    } catch {
      setActionError(ACTION_FAILED_MESSAGE)
    } finally {
      setBusy(null)
    }
  }

  async function send(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const text = reply.trim()
    if (!text || reply.length > CARE_REPLY_MAX_LENGTH) return
    setBusy('send')
    setActionError('')
    try {
      if (await post(`/api/agent/conversations/${id}/messages`, { text })) setReply('')
    } catch {
      setActionError(ACTION_FAILED_MESSAGE)
    } finally {
      setBusy(null)
    }
  }

  // The dialog's focus trap focuses its first control on a timer; the proof box takes focus after that.
  useEffect(() => {
    if (!proofOpen) return
    const timer = window.setTimeout(() => proofRef.current?.focus(), 0)
    return () => window.clearTimeout(timer)
  }, [proofOpen])

  // A re-read that shows the ticket no longer live closes the dialog: Confirm could only be refused or ignored now.
  useEffect(() => {
    if (proofOpen && !proofGuard.current && detail?.ticket?.status !== 'open') {
      setProofOpen(false)
      setProofText('')
      setProofError('')
    }
  }, [detail, proofOpen])

  function openProof() {
    setProofText('')
    setProofError('')
    setProofOpen(true)
  }

  function closeProof() {
    setProofOpen(false)
    setProofText('')
    setProofError('')
  }

  /** While the close is in flight Escape, the backdrop, the X and Hủy do nothing. */
  function dismissProof() {
    if (!proofGuard.current) closeProof()
  }

  /** Closes the ticket with the typed proof: one request per confirm; a refusal keeps the text and the dialog. */
  async function submitProof() {
    const proofLength = Array.from(proofText.trim()).length
    if (proofGuard.current || proofLength < CARE_PROOF_MIN_LENGTH || proofLength > CARE_PROOF_MAX_LENGTH) return
    proofGuard.current = true
    setProofBusy(true)
    setProofError('')
    try {
      const response = await fetch(`/api/agent/conversations/${id}/close`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resolution_proof_vi: proofText.trim() }),
      })
      if (response.ok) {
        closeProof()
        await refresh()
        // The dialog's focus trap returns focus to its trigger on a timer; the heading takes focus after that.
        window.setTimeout(() => headingRef.current?.focus(), 0)
        return
      }
      const json = await response.json().catch(() => null)
      const code: unknown = json?.error?.code
      const known = typeof code === 'string' && Object.prototype.hasOwnProperty.call(PROOF_REFUSAL, code)
      setProofError(known ? PROOF_REFUSAL[code as string] : ACTION_FAILED_MESSAGE)
      if (response.status === 409) await refresh()
    } catch {
      setProofError(ACTION_FAILED_MESSAGE)
    } finally {
      proofGuard.current = false
      setProofBusy(false)
    }
  }

  if (!detail) {
    if (!loadError) return <p role="status" className={styles.empty}>Đang tải hội thoại...</p>
    return (
      <section className={kit.pn}>
        <div className={styles.stateBox}>
          <p role="alert" className={styles.error}>{LOAD_FAILED_MESSAGE}</p>
          <Button variant="secondary" size="sm" onClick={() => refresh().then((ok) => setLoadError(!ok))}>Thử lại</Button>
        </div>
      </section>
    )
  }

  const { session, messages, summary_parts: summary, quick_replies: quickReplies } = detail
  const ticket = detail.ticket ?? null
  // A live ticket changes only the close action: it asks for the proof first.
  const liveTicket = ticket?.status === 'open'
  const proofLength = Array.from(proofText.trim()).length
  const proofValid = proofLength >= CARE_PROOF_MIN_LENGTH && proofLength <= CARE_PROOF_MAX_LENGTH
  const holderIsOther = session.assigned_to !== null && !session.assigned_to_me
  // Server rule: the assignee, the manager, or anyone while nobody holds the session may give back or close it.
  const mayActOnHeld = session.assigned_to_me || role === 'manager' || session.assigned_to === null
  const canTakeOver = !holderIsOther && (session.status === 'open' || (session.status === 'handed_off' && session.assigned_to === null))
  const canReassign = role === 'manager' && holderIsOther && session.status !== 'closed'
  const canRelease = session.status === 'handed_off' && mayActOnHeld
  const canClose = session.status !== 'closed' && mayActOnHeld
  const canReply = session.status === 'handed_off' && session.assigned_to_me
  // A reopened ticket on a closed conversation: the server lets only a manager or the ticket's own owner resolve it (PostgresCareReplyWriter.ts close).
  const canCloseReopened = session.status === 'closed' && liveTicket && (role === 'manager' || (viewerId !== '' && ticket?.ownerUserId === viewerId))
  const hasSummary = summary !== null && SUMMARY_FIELDS.some(([key]) => summary[key])

  const replyHint =
    session.status === 'closed'
      ? 'Phiên đã đóng. Không gửi thêm tin nhắn được.'
      : holderIsOther
        ? role === 'manager'
          ? 'Bấm Nhận lại phiên để trả lời.'
          : 'Người khác đang tiếp nhận phiên này.'
        : 'Bấm Tiếp nhận tư vấn để trả lời.'

  function reassign() {
    if (window.confirm(REASSIGN_CONFIRM)) void runAction('takeover')
  }

  return (
    <>
      <section className={kit.pn} aria-labelledby="conversation-detail-title">
        <Link href={`${basePath}/conversations`} className={styles.back}>← Danh sách hội thoại</Link>
        <div className={styles.statusRow}>
          <h2 id="conversation-detail-title" ref={headingRef} tabIndex={-1} className={styles.customerTitle}>{session.customer_label}</h2>
          <span className={styles.badge}>{CHANNEL_LABEL[session.channel]}</span>
          <span className={styles.meta}>{KIND_LABEL[session.kind]}</span>
          <span className={`${styles.pill} ${PILL_CLASS[session.status]}`}>{STATUS_LABEL[session.status]}</span>
          {session.assigned_to_me && <span className={styles.mine}>Bạn đang tiếp nhận</span>}
        </div>
        {ticket && <p className={`${styles.note} ${styles.actionError}`}>{ticketLine(ticket)}</p>}
        {(canTakeOver || canReassign || canRelease || canClose || canCloseReopened) && (
          <div className={styles.actions}>
            {canTakeOver && (
              <Button variant="primary" isLoading={busy === 'takeover'} disabled={busy !== null} onClick={() => runAction('takeover')}>
                Tiếp nhận tư vấn
              </Button>
            )}
            {canReassign && (
              <Button variant="primary" isLoading={busy === 'takeover'} disabled={busy !== null} onClick={reassign}>
                Nhận lại phiên
              </Button>
            )}
            {canRelease && (
              <Button variant="secondary" isLoading={busy === 'release'} disabled={busy !== null} onClick={() => runAction('release')}>
                Trả lại cho AI
              </Button>
            )}
            {canClose && (
              <Button
                variant="secondary"
                isLoading={busy === 'close'}
                disabled={busy !== null}
                onClick={liveTicket ? openProof : () => runAction('close')}
              >
                Đóng phiên
              </Button>
            )}
            {canCloseReopened && (
              <Button variant="secondary" disabled={busy !== null} onClick={openProof}>
                Đóng phiếu
              </Button>
            )}
          </div>
        )}
        {actionError && <p role="alert" className={`${styles.error} ${styles.actionError}`}>{actionError}</p>}
      </section>

      <div className={styles.detailGrid}>
        <section className={kit.pn} aria-label="Nội dung hội thoại">
          <div role="log" aria-label="Tin nhắn" ref={threadRef} className={styles.thread}>
            {messages.length === 0 && <p className={styles.empty}>Chưa có tin nhắn.</p>}
            {messages.map((message) => (
              <MessageBubble key={message.id} message={message} />
            ))}
          </div>

          <div className={styles.replyArea}>
            {canReply ? (
              <form className={styles.replyForm} onSubmit={send}>
                {quickReplies.length > 0 && (
                  <div className={styles.chips} role="group" aria-label="Gợi ý trả lời nhanh">
                    {quickReplies.map((quick) => (
                      <button
                        key={quick}
                        type="button"
                        className={styles.chip}
                        onClick={() => {
                          setReply(quick)
                          replyRef.current?.focus()
                        }}
                      >
                        {quick}
                      </button>
                    ))}
                  </div>
                )}
                <label htmlFor="care-reply" className={kit.fl}>Trả lời khách</label>
                <textarea
                  id="care-reply"
                  ref={replyRef}
                  className={styles.textarea}
                  rows={3}
                  maxLength={CARE_REPLY_MAX_LENGTH}
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                />
                <div className={styles.replyFooter}>
                  <span className={styles.counter}>{`${reply.length}/${CARE_REPLY_MAX_LENGTH}`}</span>
                  <Button
                    type="submit"
                    variant="primary"
                    isLoading={busy === 'send'}
                    disabled={busy !== null || reply.trim() === ''}
                  >
                    Gửi tin nhắn
                  </Button>
                </div>
              </form>
            ) : (
              <p className={styles.note}>{replyHint}</p>
            )}
            {session.channel === 'zalo' && (
              <p className={styles.note}>Kênh Zalo đang chờ kiểm API — tin sẽ gửi khi bật</p>
            )}
          </div>
        </section>

        <section className={kit.pn} aria-labelledby="conversation-summary-title">
          <div className={kit.ph}>
            <h2 id="conversation-summary-title">Tóm tắt</h2>
          </div>
          {hasSummary && summary ? (
            <dl className={styles.summary}>
              {SUMMARY_FIELDS.filter(([key]) => summary[key]).map(([key, label]) => (
                <div key={key}>
                  <dt>{label}</dt>
                  <dd>{summary[key]}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className={styles.empty}>Chưa có tóm tắt — sẽ có sau vài tin nhắn</p>
          )}
        </section>
      </div>

      <Modal isOpen={proofOpen} onClose={dismissProof} title="Đóng phiếu chăm sóc" size="sm" describedBy="care-proof-hint">
        <form
          className={styles.proofForm}
          onSubmit={(event) => {
            event.preventDefault()
            void submitProof()
          }}
        >
          <label htmlFor="care-proof-text" className={kit.fl}>Đã xử lý thế nào</label>
          <textarea
            id="care-proof-text"
            ref={proofRef}
            className={styles.textarea}
            rows={4}
            value={proofText}
            aria-describedby="care-proof-hint care-proof-count"
            aria-invalid={proofText.trim() !== '' && !proofValid}
            onChange={(e) => setProofText(e.target.value)}
          />
          <p id="care-proof-hint" className={styles.note}>
            {`Viết từ ${CARE_PROOF_MIN_LENGTH} đến ${CARE_PROOF_MAX_LENGTH} ký tự.`}
          </p>
          {session.status === 'closed' && <p className={styles.note}>Hội thoại vẫn đóng; chỉ phiếu chăm sóc được đóng.</p>}
          {proofError && <p role="alert" className={styles.error}>{proofError}</p>}
          <div className={styles.replyFooter}>
            <span id="care-proof-count" className={styles.counter}>{`${proofLength}/${CARE_PROOF_MAX_LENGTH}`}</span>
            <div className={styles.actions}>
              <Button type="button" variant="secondary" disabled={proofBusy} onClick={dismissProof}>
                Hủy
              </Button>
              <Button type="submit" variant="primary" isLoading={proofBusy} disabled={!proofValid}>
                Đóng phiếu
              </Button>
            </div>
          </div>
        </form>
      </Modal>
    </>
  )
}

function MessageBubble({ message }: { message: CareMessage }) {
  return (
    <div className={`${styles.bubble} ${BUBBLE_CLASS[message.role]}`}>
      <span className={styles.bubbleLabel}>{SENDER_LABEL[message.role]}</span>
      <p className={styles.bubbleText}>{message.content}</p>
      <time dateTime={message.created_at} className={styles.bubbleTime}>
        {new Date(message.created_at).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
      </time>
    </div>
  )
}
