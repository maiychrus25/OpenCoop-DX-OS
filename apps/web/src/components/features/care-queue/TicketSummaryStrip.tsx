// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React from 'react'
import { Button } from '@/components/ui/Button'
import { dataStatusText, TOPIC_LABEL, TOPIC_ORDER } from './care-queue-format'
import styles from './care-queue.module.css'
import type { TicketSummary } from './types'

interface Props {
  summary: TicketSummary | null
  error: boolean
  onRetry: () => void
}

/** Counts only: open tickets, their topics, and how many are warning or breached on each clock. The list below is never hidden by this strip. */
export function TicketSummaryStrip({ summary, error, onRetry }: Props) {
  return (
    <section className={styles.section} aria-labelledby="care-queue-summary-title">
      <h2 id="care-queue-summary-title" className={styles.sectionTitle}>Tổng hợp</h2>
      {error && (
        <div className={styles.stateBox}>
          <p role="alert" className={styles.error}>Không tải được tổng hợp. Vui lòng thử lại.</p>
          <Button variant="secondary" size="sm" onClick={onRetry}>Thử lại</Button>
        </div>
      )}
      {!summary && !error && <p role="status" className={styles.status}>Đang tải tổng hợp...</p>}
      {summary && (
        <>
          <p className={styles.count}>
            {summary.open} <span className={styles.hint}>phiếu đang mở</span>
          </p>
          {TOPIC_ORDER.some((topic) => summary.byTopic[topic] > 0) && (
            <ul className={styles.chips} aria-label="Phiếu đang mở theo chủ đề">
              {TOPIC_ORDER.filter((topic) => summary.byTopic[topic] > 0).map((topic) => (
                <li key={topic} className={styles.chip}>
                  {TOPIC_LABEL[topic]} <span className={styles.chipCount}>{summary.byTopic[topic]}</span>
                </li>
              ))}
            </ul>
          )}
          <p className={styles.clockRow}>
            <span>Hạn phản hồi: {summary.sla.response.warning} sắp quá hạn, {summary.sla.response.breached} quá hạn</span>
          </p>
          <p className={styles.clockRow}>
            <span>Hạn giải quyết: {summary.sla.resolution.warning} sắp quá hạn, {summary.sla.resolution.breached} quá hạn</span>
          </p>
          {summary.partial && <p className={styles.hint}>Chỉ tính trên 500 phiếu mở cũ nhất.</p>}
          <p className={styles.hint}>Dữ liệu: {dataStatusText(summary.dataStatus)}</p>
        </>
      )}
    </section>
  )
}
