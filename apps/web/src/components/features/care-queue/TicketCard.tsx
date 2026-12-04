// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import Link from 'next/link'
import React from 'react'
import { Button } from '@/components/ui/Button'
import { CHANNEL_LABEL } from '@/components/features/care/care-format'
import type { CareChannel } from '@/components/features/care/types'
import { conversationPath } from '@/application/care/conversation-link'
import {
  actionRights,
  CLOCK_LABEL,
  clockText,
  dataStatusText,
  formatVnDateTime,
  ownerText,
  satisfactionText,
  topicText,
} from './care-queue-format'
import styles from './care-queue.module.css'
import type { CareTicket, ClockView } from './types'

export type ActionKind = 'pause' | 'resume' | 'reopen'

interface Props {
  ticket: CareTicket
  role: 'manager' | 'officer'
  viewerId: string
  onAction: (kind: ActionKind, ticket: CareTicket) => void
}

const CLOCK_NAME = { response: 'Hạn phản hồi', resolution: 'Hạn giải quyết' } as const

function Clock({ name, clock }: { name: keyof typeof CLOCK_NAME; clock: ClockView }) {
  return (
    <div className={styles.clock}>
      <span className={styles.clockName}>{CLOCK_NAME[name]}</span>
      <span className={styles.clockState} data-state={clock.state}>{CLOCK_LABEL[clock.state]}</span>
      {clock.state !== 'not_applicable' && <span className={styles.clockMinutes}>{clockText(clock)}</span>}
    </div>
  )
}

/** One ticket: the customer label (never a phone or channel id), the owner, both service clocks in words, and the actions the server allows. */
export function TicketCard({ ticket, role, viewerId, onAction }: Props) {
  const isManager = role === 'manager'
  const rights = actionRights(ticket, { id: viewerId, isManager })
  const channel = CHANNEL_LABEL[ticket.channel as CareChannel] ?? ticket.channel
  const closed = ticket.status === 'closed'

  return (
    <li className={styles.card} data-ticket-id={ticket.id} tabIndex={-1}>
      <div className={styles.cardTop}>
        <strong className={styles.customer}>{ticket.customerLabel}</strong>
        <span className={styles.badge}>{channel}</span>
        <span className={`${styles.pill} ${closed ? styles.pillClosed : styles.pillOpen}`}>{closed ? 'Đã đóng' : 'Đang mở'}</span>
      </div>
      <p className={styles.meta}>Chủ đề: {topicText(ticket.topic)}</p>
      <p className={styles.meta}>{ownerText(ticket, isManager)}</p>
      <div className={styles.clocks}>
        <Clock name="response" clock={ticket.sla.response} />
        <Clock name="resolution" clock={ticket.sla.resolution} />
      </div>
      <p className={styles.meta}>Mở lúc {formatVnDateTime(ticket.openedAt)}</p>
      {ticket.closedAt && <p className={styles.meta}>Đóng lúc {formatVnDateTime(ticket.closedAt)}</p>}
      <p className={styles.meta}>{satisfactionText(ticket.csat.score)}</p>
      <p className={styles.meta}>Dữ liệu: {dataStatusText(ticket.dataStatus)}</p>
      <div className={styles.actions}>
        <Link href={conversationPath(role, ticket.sessionId)} className={styles.link}>Mở hội thoại</Link>
        {rights.pause && <Button variant="secondary" size="sm" onClick={() => onAction('pause', ticket)}>Tạm dừng</Button>}
        {rights.resume && <Button variant="secondary" size="sm" onClick={() => onAction('resume', ticket)}>Tiếp tục</Button>}
        {rights.reopen && <Button variant="secondary" size="sm" onClick={() => onAction('reopen', ticket)}>Mở lại</Button>}
      </div>
    </li>
  )
}
