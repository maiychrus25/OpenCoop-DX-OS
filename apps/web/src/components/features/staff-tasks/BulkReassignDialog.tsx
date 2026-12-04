// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import kit from '@/components/features/farmer-web/kit.module.css'
import type { HandoverReasonCode } from '@/domain/agent/ports/StaffTaskRepository'
import { fetchJson } from '@/lib/api/fetch-json'
import { HandoverReasonField } from './HandoverReasonField'
import styles from './staff-tasks.module.css'
import type { AssigneeOption } from './types'

const ACTION_FAILED = 'Không thực hiện được. Vui lòng thử lại.'
const ASSIGNEES_FAILED = 'Chưa lấy được danh sách cán bộ. Vui lòng thử lại sau.'

interface BulkResult { moved: unknown[]; remaining: number; not_moved: { task_id: string; title_vi: string; reason: string }[] }

/** What the server answered for a bulk move, for the section to show: the moved count and each task that stayed, with its reason code. */
export interface BulkReport {
  fromName: string
  toName: string
  moved: number
  remaining: number
  notMoved: { task_id: string; title_vi: string; reason: string }[]
}

/**
 * Gives every unfinished task of one person who left to another person (WP05-04). Two steps: choose the person and the reason, then confirm
 * the count. Each step moves focus to where the user needs to act next. `onDone` gets the answer; the section shows it.
 */
export function BulkReassignDialog({ from, count, onClose, onDone }: {
  from: { ref: string; name: string }
  count: number
  onClose: () => void
  onDone: (report: BulkReport) => void
}) {
  const [options, setOptions] = useState<AssigneeOption[] | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [target, setTarget] = useState('')
  const [reason, setReason] = useState<HandoverReasonCode | ''>('')
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const selectRef = useRef<HTMLSelectElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const sentenceRef = useRef<HTMLParagraphElement>(null)
  const firstStep = useRef(true)

  useEffect(() => {
    let active = true
    fetchJson<{ assignees: AssigneeOption[] }>('/api/staff-tasks/assignees')
      .then((body) => active && setOptions(body.assignees.filter((a) => a.ref !== from.ref)))
      .catch(() => active && setLoadError(true))
    return () => {
      active = false
    }
  }, [from.ref])

  // The button that carried the focus has left the form on a step change: the focus goes to the new step's first thing to act on.
  useEffect(() => {
    if (firstStep.current) {
      firstStep.current = false
      return
    }
    if (confirming) sentenceRef.current?.focus()
    else (selectRef.current ?? cancelRef.current)?.focus()
  }, [confirming])

  const chosen = options?.find((o) => o.ref === target)

  function review(event: React.FormEvent) {
    event.preventDefault()
    if (target && reason) setConfirming(true)
  }

  async function send(event: React.FormEvent) {
    event.preventDefault()
    if (!chosen || !reason || busy) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/staff-tasks/reassign-bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ from_ref: from.ref, to_ref: chosen.ref, reason_code: reason }),
      })
      if (!response.ok) {
        const json = await response.json().catch(() => null)
        setError(json?.error?.message || ACTION_FAILED)
        return
      }
      const body = (await response.json()) as BulkResult
      onDone({ fromName: from.name, toName: chosen.name, moved: body.moved.length, remaining: body.remaining, notMoved: body.not_moved })
    } catch {
      setError(ACTION_FAILED)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal isOpen onClose={busy ? () => undefined : onClose} title={`Giao tất cả việc của ${from.name}`} size="sm">
      {!confirming && (
        <form className={styles.dialog} onSubmit={review}>
          <p className={styles.hint}>{from.name} đã rời HTX và còn {count} việc chưa xong.</p>
          {loadError && <p role="alert" className={styles.error}>{ASSIGNEES_FAILED}</p>}
          {!loadError && options === null && <p role="status" className={styles.hint}>Đang tải danh sách...</p>}
          {options && (
            <label className={kit.fl}>
              Người nhận
              <select ref={selectRef} className={`${kit.inp} ${styles.select}`} value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="">Chọn người nhận</option>
                {options.map((o) => (
                  <option key={o.ref} value={o.ref}>{o.name}{o.role === 'manager' ? ' (trưởng HTX)' : ''}</option>
                ))}
              </select>
            </label>
          )}
          <HandoverReasonField value={reason} onChange={setReason} />
          <div className={styles.dialogActions}>
            <Button ref={cancelRef} variant="secondary" size="sm" onClick={onClose}>Hủy</Button>
            <Button type="submit" size="sm" disabled={!target || !reason}>Xem lại</Button>
          </div>
        </form>
      )}
      {confirming && (
        <form className={styles.dialog} onSubmit={send}>
          <p ref={sentenceRef} tabIndex={-1} className={styles.hint}>
            Giao {count} việc của {from.name} cho {chosen?.name ?? 'người nhận'}? Việc đã nộp kết quả sẽ bị xoá phần nộp, và việc này không hoàn tác được.
          </p>
          {error && <p role="alert" className={styles.error}>{error}</p>}
          <div className={styles.dialogActions}>
            <Button variant="secondary" size="sm" onClick={() => setConfirming(false)} disabled={busy}>Quay lại</Button>
            <Button type="submit" size="sm" isLoading={busy}>Giao {count} việc</Button>
          </div>
        </form>
      )}
    </Modal>
  )
}
