// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import React, { useEffect, useRef, useState } from 'react'
import { AlertOctagon, AlertTriangle, Info } from 'lucide-react'
import { Pill } from '@/components/ui/Pill'
import { DATA_PROVENANCE_LABELS_VI } from '@/domain/shared/data-provenance'
import { IssueActions, type CloseOutcome, type IssueActionKind, type PendingAction } from './IssueActions'
import { CLOSED_STATUSES, DIMENSION_LABEL, SEVERITY_LABEL, STATUS_LABEL, formatVnTime, type IssueRow } from './issue-labels'
import styles from './issue-queue.module.css'

export type { IssueRow } from './issue-labels'

export interface IssueSection { key: string; title: string; items: IssueRow[]; nextHref: string | null }

const SUCCESS: Record<IssueActionKind, string> = {
  ack: 'Đã ghi nhận: mục này đã được nhận.',
  RESOLVED: 'Đã đóng mục: đã xử lý. Số liệu đã lưu không thay đổi.',
  DISMISSED: 'Đã bỏ qua mục. Số liệu đã lưu không thay đổi.',
}
const FAILED = 'Không thực hiện được. Vui lòng thử lại.'
const NOTE_REFUSED = 'Ghi chú chưa hợp lệ: cần ít nhất 10 ký tự và không quá 2000 ký tự.'

/** The sentence for a refusal: each status and code has its own, so the manager knows what happened. */
function refusal(status: number, code: string | undefined): string {
  if (status === 403) return code === 'DQ_DISMISS_FORBIDDEN' ? 'Chỉ quản lý được bỏ qua mục chặn (P0).' : 'Anh/chị không có quyền thực hiện thao tác này.'
  if (status === 404) return 'Mục này không còn tồn tại hoặc không thuộc HTX của anh/chị. Danh sách đã được tải lại.'
  if (status === 409) return 'Mục này vừa được đóng ở nơi khác. Danh sách đã được tải lại.'
  if (status === 401) return 'Phiên đăng nhập đã hết. Hãy đăng nhập lại.'
  if (status === 400 && code === 'VALIDATION_ERROR') return NOTE_REFUSED
  return FAILED
}

const SEVERITY_ICON = { P0_BLOCKER: AlertOctagon, P1_WARN: AlertTriangle, P2_INFO: Info } as const
const SEVERITY_TONE = { P0_BLOCKER: 'red', P1_WARN: 'amber', P2_INFO: 'info' } as const

interface Props {
  sections: IssueSection[]
  emptyText: string
}

/** The queue: a live sentence for every action, kept mounted above the items so it survives a refresh. */
export function IssueQueue({ sections, emptyText }: Props) {
  const router = useRouter()
  const busy = useRef(false)
  const live = useRef<HTMLParagraphElement>(null)
  const [pending, setPending] = useState<PendingAction | null>(null)
  const [message, setMessage] = useState('')
  // The item that just succeeded stays locked until the refreshed list (a new `sections`) arrives: no false "closed elsewhere" from a second click.
  const [settled, setSettled] = useState<string | null>(null)
  useEffect(() => setSettled(null), [sections])

  // The ref is set before any state, so a second click in the same act sends nothing.
  async function run(item: IssueRow, action: IssueActionKind, body?: { outcome: CloseOutcome; note: string; ref?: string }) {
    if (busy.current) return
    busy.current = true
    setPending({ id: item.id, action })
    setMessage('')
    try {
      const path = action === 'ack' ? 'acknowledge' : 'resolve'
      const init = body
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
        : { method: 'POST' }
      const response = await fetch(`/api/data-quality/issues/${encodeURIComponent(item.id)}/${path}`, init)
      if (response.ok) {
        setMessage(SUCCESS[action])
        setSettled(item.id)
        router.refresh()
      } else {
        const json = await response.json().catch(() => null)
        setMessage(refusal(response.status, json?.error?.code))
        // 404 and 409 mean the list has moved on: reload it, and the sentence stays where it is.
        if (response.status === 404 || response.status === 409) router.refresh()
      }
    } catch {
      setMessage(FAILED)
    } finally {
      busy.current = false
      setPending(null)
      live.current?.focus()
    }
  }

  const nothingToShow = sections.every((section) => section.items.length === 0)

  return (
    <div className={styles.queue}>
      <p ref={live} tabIndex={-1} aria-live="polite" className={styles.live}>{message}</p>
      {nothingToShow && <p className={styles.empty}>{emptyText}</p>}
      {!nothingToShow && sections.map((section) => (
        <section key={section.key} aria-labelledby={`dq-group-${section.key}`} className={styles.group}>
          <h2 id={`dq-group-${section.key}`} className={styles.groupTitle}>{section.title}</h2>
          {section.items.length === 0 && <p className={styles.empty}>Không có mục nào trong nhóm này.</p>}
          <ul className={styles.list}>
            {section.items.map((item) => {
              const Icon = SEVERITY_ICON[item.severity]
              const closed = CLOSED_STATUSES.includes(item.status)
              return (
                <li key={item.id}>
                  <article className={styles.card} aria-labelledby={`dq-${item.id}-rule`}>
                    <div className={styles.head}>
                      <h3 id={`dq-${item.id}-rule`} className={styles.rule}>{item.rule_id}</h3>
                      <div className={styles.badges}>
                        <Pill tone={SEVERITY_TONE[item.severity]} size="md"><Icon size={14} aria-hidden="true" />{SEVERITY_LABEL[item.severity]}</Pill>
                        <Pill tone="neutral" size="md">{STATUS_LABEL[item.status]}</Pill>
                        {item.exclude_from_kpi && <Pill tone="amber" size="md">Loại khỏi KPI</Pill>}
                      </div>
                    </div>
                    <dl className={styles.facts}>
                      <div><dt>Chiều dữ liệu</dt><dd>{DIMENSION_LABEL[item.dimension]}</dd></div>
                      <div><dt>Phát hiện</dt><dd><time dateTime={item.detected_at}>{formatVnTime(item.detected_at)}</time></dd></div>
                      <div><dt>Nguồn</dt><dd><code className={styles.code}>{item.source_table}</code> <code className={styles.code}>{item.source_record_id}</code></dd></div>
                      <div><dt>Trạng thái dữ liệu</dt><dd>{DATA_PROVENANCE_LABELS_VI[item.data_status]}</dd></div>
                      {item.detail.map((row) => (
                        <div key={row.label}><dt>{row.label}</dt><dd>{row.value}</dd></div>
                      ))}
                      {item.acknowledged_at && <div><dt>Đã nhận</dt><dd><time dateTime={item.acknowledged_at}>{formatVnTime(item.acknowledged_at)}</time></dd></div>}
                      {closed && item.resolved_at && <div><dt>Đã đóng</dt><dd><time dateTime={item.resolved_at}>{formatVnTime(item.resolved_at)}</time></dd></div>}
                      {closed && <div><dt>Ghi chú</dt><dd>{item.resolution_note ?? '—'}</dd></div>}
                      {closed && item.resolution_ref && <div><dt>Tham chiếu</dt><dd>{item.resolution_ref}</dd></div>}
                    </dl>
                    {!closed && (
                      <IssueActions
                        item={item}
                        headingId={`dq-${item.id}-rule`}
                        excluded={item.exclude_from_kpi}
                        locked={settled === item.id}
                        pending={pending}
                        onAcknowledge={() => run(item, 'ack')}
                        onClose={(outcome, note, ref) => run(item, outcome, { outcome, note, ...(ref ? { ref } : {}) })}
                      />
                    )}
                  </article>
                </li>
              )
            })}
          </ul>
          {section.nextHref && <Link href={section.nextHref} className={styles.more}>Xem thêm</Link>}
        </section>
      ))}
    </div>
  )
}
