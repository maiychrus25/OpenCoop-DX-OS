// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useId } from 'react'
import Link from 'next/link'
import { AlertTriangle, CircleDashed, FlaskConical } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Pill } from '@/components/ui/Pill'
import type { ActionHub } from '@/application/action-hub/GetActionHubUseCase'
import type { BlockKey, HubBlock, HubItem } from '@/domain/action-hub/action-hub'
import type { KpiCard } from '@/domain/action-hub/kpi-cards'
import type { DataProvenance } from '@/domain/shared/data-provenance'
import { formatVnDateTime } from '@/components/features/data-quality/format'
import { formatDueDate } from '@/components/features/staff-tasks/task-format'
import boardStyles from '@/components/features/board/board.module.css'
import { ACTION_LABEL, BLOCK_LOAD_FAILED, BLOCK_RETRY_FAILED, BLOCK_TITLE, KIND_LABEL, TOP_LABEL, WAIT_ACTIONS, fullPageHref } from './action-hub-copy'
import styles from './action-hub.module.css'

/** `synthetic` and `insufficient_evidence` are named in text with an icon; `real` says nothing extra. */
function DataStatusLabel({ status }: { status: DataProvenance }) {
  if (status === 'real') return null
  if (status === 'synthetic') return <Pill tone="muted"><FlaskConical size={14} aria-hidden="true" />Dữ liệu mẫu</Pill>
  return <Pill tone="wait"><CircleDashed size={14} aria-hidden="true" />Chưa đủ bằng chứng</Pill>
}

const numberVi = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 })

/** A decimal string or a number is grouped; anything else is shown as it came. */
function formatKpiValue(value: number | string): string {
  const numeric = typeof value === 'number' ? value : /^-?\d+(\.\d+)?$/.test(value) ? Number(value) : null
  return numeric === null ? String(value) : numberVi.format(numeric)
}

function HubRow({ item }: { item: HubItem }) {
  const label = ACTION_LABEL[item.action]
  const titleId = useId()
  return (
    <li className={styles.item}>
      <div className={styles.itemText}>
        <p id={titleId} className={styles.itemTitle}>{item.titleVi}</p>
        <p className={styles.meta}>
          {item.dueDate && <span>{`Hạn: ${formatDueDate(item.dueDate)}`}</span>}
          {item.overdue && <span className={styles.overdue}><AlertTriangle size={14} aria-hidden="true" />Quá hạn</span>}
          {item.ownerVi && <span>{`Người phụ trách: ${item.ownerVi}`}</span>}
          {typeof item.goalLabelVi === 'string' && item.goalLabelVi.trim() !== '' && <span>{`Mục tiêu: ${item.goalLabelVi}`}</span>}
        </p>
        <DataStatusLabel status={item.dataStatus} />
      </div>
      {WAIT_ACTIONS.has(item.action)
        ? <span className={styles.waiting}>{label}</span>
        : <Link href={item.href} className={styles.action} aria-describedby={titleId}>{label}</Link>}
    </li>
  )
}

function BlockSection({ block, role, onRetry, retryFailed }: { block: HubBlock; role: string; onRetry: (key: BlockKey) => void; retryFailed: boolean }) {
  const id = useId()
  const more = fullPageHref(block.key, role)
  return (
    <section className={boardStyles.block} aria-labelledby={id}>
      <h3 id={id} className={boardStyles.blockTitle}>{BLOCK_TITLE[block.key]}</h3>
      {block.state === 'ok' && <ul className={styles.rows}>{block.items.map((item) => <HubRow key={item.id} item={item} />)}</ul>}
      {block.state === 'empty' && <p className={boardStyles.muted}>Hiện không có mục nào.</p>}
      {block.state === 'error' && (
        <div className={styles.rows}>
          <p role="alert" className={boardStyles.failed}>{retryFailed ? BLOCK_RETRY_FAILED : BLOCK_LOAD_FAILED}</p>
          <Button variant="secondary" size="sm" className={styles.retry} onClick={() => onRetry(block.key)}>Thử lại</Button>
        </div>
      )}
      {block.partial && (
        <p className={boardStyles.muted}>
          Danh sách chưa đầy đủ.
          {more && <> <Link href={more} className={styles.link}>Xem đầy đủ</Link></>}
        </p>
      )}
    </section>
  )
}

function KpiCardView({ card }: { card: KpiCard }) {
  return (
    <article className={boardStyles.block}>
      <p className={boardStyles.muted}>{KIND_LABEL[card.kind]}</p>
      <h4 className={styles.kpiLabel}>{card.labelVi}</h4>
      {card.value === null
        ? <p className={styles.noValue}>Chưa có số liệu</p>
        : <p className={boardStyles.bigValue}>{formatKpiValue(card.value)} <span className={boardStyles.unit}>{card.unit}</span></p>}
      <p className={boardStyles.line}>{card.decisionVi}</p>
      {card.ownerRoleVi && <p className={boardStyles.muted}>{`Người chịu trách nhiệm: ${card.ownerRoleVi}`}</p>}
      <p className={boardStyles.muted}>{`Cập nhật: ${formatVnDateTime(card.asOf)}`}</p>
      <DataStatusLabel status={card.dataStatus} />
      <Link href={card.drillDownHref} className={styles.link} aria-label={`Xem chi tiết: ${card.labelVi}`}>Xem chi tiết</Link>
    </article>
  )
}

/** The three parts of the hub in order: the top three, the KPI cards (none in zero-app mode), then the blocks. */
export function ActionHubContent({ hub, onRetry, busy, retryFailedKey }: { hub: ActionHub; onRetry: (key?: BlockKey) => void; busy: boolean; retryFailedKey: BlockKey | null }) {
  const blocks = hub.blocks.filter((block) => block.state !== 'not_applicable')
  return (
    <div className={styles.content} aria-busy={busy}>
      {hub.top.length === 0
        ? <p className={boardStyles.muted}>Hiện chưa có việc nào cần làm trước.</p>
        : <ol className={styles.rows} aria-label={TOP_LABEL}>{hub.top.map((item) => <HubRow key={item.id} item={item} />)}</ol>}
      {!hub.neutral && hub.kpis.length > 0 && <KpiSection cards={hub.kpis} />}
      <div className={boardStyles.grid}>
        {blocks.map((block) => <BlockSection key={block.key} block={block} role={hub.role} onRetry={(key) => onRetry(key)} retryFailed={retryFailedKey === block.key} />)}
      </div>
    </div>
  )
}

function KpiSection({ cards }: { cards: KpiCard[] }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={styles.kpiSection}>
      <h3 id={id} className={styles.subheading}>Chỉ số chính</h3>
      <ul className={`${boardStyles.grid} ${styles.plainList}`}>
        {cards.map((card) => <li key={card.id}><KpiCardView card={card} /></li>)}
      </ul>
    </section>
  )
}
