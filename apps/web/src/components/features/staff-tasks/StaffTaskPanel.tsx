// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import Link from 'next/link'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { SegmentedFilter } from '@/components/ui/SegmentedFilter'
import kit from '@/components/features/farmer-web/kit.module.css'
import { fetchJson, LOAD_FAILED_MESSAGE } from '@/lib/api/fetch-json'
import type { HandoverReasonCode } from '@/domain/agent/ports/StaffTaskRepository'
import { sopIdForPilotSource } from '@/domain/playbook/pilot-sop-map'
import { OrphanTasksSection } from './OrphanTasksSection'
import { ReassignDialog } from './ReassignDialog'
import { TaskTextDialog } from './TaskTextDialog'
import { formatDueDate, isOverdue, sourceLabel, sourceLinkLabel, STATUS_LABEL } from './task-format'
import styles from './staff-tasks.module.css'
import type { StaffTaskItem, TaskStatus } from './types'

const ACTION_FAILED = 'Không thực hiện được. Vui lòng thử lại.'
const STALE_MESSAGE = 'Việc vừa được cập nhật ở nơi khác. Đã tải lại danh sách.'
const PILL_CLASS: Record<TaskStatus, string> = { open: styles.pillOpen, in_progress: styles.pillProgress, done: styles.pillDone }

type Scope = 'mine' | 'all'
type View = 'active' | 'done' | 'accept'
type RowAction = 'start' | 'done' | 'accept'
type TextAction = 'submit' | 'reject' | 'done'
interface Failure { message: string; stale: boolean }
interface Dialog { kind: TextAction; task: StaffTaskItem }

const localToday = (): string => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

async function errorMessage(response: Response): Promise<string> {
  const json = await response.json().catch(() => null)
  return json?.error?.message || ACTION_FAILED
}

/**
 * The tasks of the signed-in officer or manager (a manager can also look at the whole cooperative and at the tasks awaiting acceptance).
 * `handoverEnabled` is DXOS_STAFF_TASK_HANDOVER read by the server page: on, "Xong" asks for the result and "Giao lại" for a reason.
 * `sopLinkEnabled` is DXOS_SOP_LINK read by the server page: on, a pilot step task links to its sample SOP ("Xem quy trình mẫu").
 */
export function StaffTaskPanel({ role, viewerId, handoverEnabled = false, sopLinkEnabled = false }: {
  role: 'manager' | 'officer' | 'accountant'
  viewerId: string
  handoverEnabled?: boolean
  sopLinkEnabled?: boolean
}) {
  const [scope, setScope] = useState<Scope>('mine')
  const [view, setView] = useState<View>('active')
  const [tasks, setTasks] = useState<StaffTaskItem[] | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [retryKey, setRetryKey] = useState(0)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null)
  const [notice, setNotice] = useState('')
  // Success text only; it shares the always-mounted status line with the loading text.
  const [success, setSuccess] = useState('')
  const latest = useRef(0)
  const [reassigning, setReassigning] = useState<StaffTaskItem | null>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const isManager = role === 'manager'
  const today = localToday()

  const load = useCallback(() => {
    if (view === 'accept') return fetchJson<{ tasks: StaffTaskItem[] }>('/api/staff-tasks?scope=accept')
    const status = view === 'active' ? 'open,in_progress' : 'done'
    return fetchJson<{ tasks: StaffTaskItem[] }>(`/api/staff-tasks?scope=${scope}&status=${status}`)
  }, [scope, view])

  // Only the newest request may change the list: a slower answer for an earlier scope or status is dropped.
  useEffect(() => {
    const mine = ++latest.current
    setTasks(null)
    setLoadError(false)
    setNotice('')
    setSuccess('')
    setRowError(null)
    load()
      .then((body) => latest.current === mine && setTasks(body.tasks))
      .catch(() => latest.current === mine && setLoadError(true))
  }, [load, retryKey])

  /** The fresh list, or null when it failed: then the panel shows the error box alone, never the old list next to it. */
  async function refresh(): Promise<StaffTaskItem[] | null> {
    const mine = ++latest.current
    try {
      const body = await load()
      if (latest.current !== mine) return null
      setTasks(body.tasks)
      setLoadError(false)
      return body.tasks
    } catch {
      if (latest.current === mine) setLoadError(true)
      return null
    }
  }

  /** One POST of a task action. Resolves to null when it went through, else what to show; a 409 means the task changed elsewhere. */
  async function post(task: StaffTaskItem, action: RowAction | TextAction, body?: Record<string, string>): Promise<Failure | null> {
    const init = body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : { method: 'POST' }
    const response = await fetch(`/api/staff-tasks/${task.id}/${action}`, init)
    if (response.ok) return null
    // 404 and 409 both mean the task may be gone or moved: the caller reloads the list.
    if (response.status === 409) return { message: STALE_MESSAGE, stale: true }
    return { message: await errorMessage(response), stale: response.status === 404 }
  }

  async function act(task: StaffTaskItem, action: RowAction) {
    setBusyId(task.id)
    setRowError(null)
    setNotice('')
    setSuccess('')
    try {
      const failure = await post(task, action)
      if (!failure) await refresh()
      else if (failure.stale) {
        const fresh = await refresh()
        // A task that left the list takes its row, and the row's message, with it: say it for the whole panel.
        if (fresh && !fresh.some((t) => t.id === task.id)) setNotice(failure.message)
        else if (fresh) setRowError({ id: task.id, message: STALE_MESSAGE })
      } else setRowError({ id: task.id, message: failure.message })
    } catch {
      setRowError({ id: task.id, message: ACTION_FAILED })
    } finally {
      setBusyId(null)
    }
  }

  /** The dialog's send: resolves to null when the dialog may close, or the message it shows. */
  async function sendText(task: StaffTaskItem, action: TextAction, body: Record<string, string>): Promise<string | null> {
    try {
      const failure = await post(task, action, body)
      if (failure?.stale) {
        // The task may be gone or moved: the dialog closes, the list reloads and the panel says why.
        setDialog(null)
        setNotice(failure.message)
        await refresh()
        return null
      }
      if (failure) return failure.message
      setDialog(null)
      await refresh()
      return null
    } catch {
      return ACTION_FAILED
    }
  }

  /** Resolves to null when the task moved, or the message the dialog shows. */
  async function reassign(task: StaffTaskItem, assigneeRef: string, reasonCode?: HandoverReasonCode): Promise<string | null> {
    try {
      const body = handoverEnabled ? { assignee_ref: assigneeRef, reason_code: reasonCode } : { assignee_ref: assigneeRef }
      const response = await fetch(`/api/staff-tasks/${task.id}/reassign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!response.ok) return await errorMessage(response)
      setReassigning(null)
      if (task.submitted_at) setSuccess('Đã giao lại. Việc đã nộp kết quả được xoá, người nhận cần nộp lại.')
      await refresh()
      return null
    } catch {
      return ACTION_FAILED
    }
  }

  const emptyText = view === 'accept' ? 'Chưa có việc nào chờ anh/chị nghiệm thu' : view === 'done' ? 'Chưa có việc nào đã xong' : 'Chưa có việc nào'
  const viewOptions = [{ value: 'active', label: 'Đang cần làm' }, { value: 'done', label: 'Đã xong' }]
  if (isManager) viewOptions.push({ value: 'accept', label: 'Chờ tôi nghiệm thu' })

  return (
    <>
      <section className={kit.pn} aria-labelledby="staff-task-title">
        <div className={kit.ph}>
          <h2 id="staff-task-title">Việc cần làm</h2>
        </div>
        <div className={styles.filters}>
          {isManager && view !== 'accept' && (
            <SegmentedFilter
              label="Phạm vi"
              value={scope}
              onChange={(v) => setScope(v as Scope)}
              options={[{ value: 'mine', label: 'Của tôi' }, { value: 'all', label: 'Cả HTX' }]}
            />
          )}
          <SegmentedFilter
            label="Trạng thái"
            value={view}
            onChange={(v) => setView(v as View)}
            options={viewOptions}
          />
        </div>

        {loadError && (
          <div className={styles.stateBox}>
            <p role="alert" className={styles.error}>{LOAD_FAILED_MESSAGE}</p>
            <Button variant="secondary" size="sm" onClick={() => setRetryKey((key) => key + 1)}>Thử lại</Button>
          </div>
        )}
        {notice && <p role="alert" className={`${styles.error} ${styles.stateBox}`}>{notice}</p>}
        <p role="status" className={styles.liveRegion}>{!loadError && tasks === null ? 'Đang tải việc...' : success}</p>
        {!loadError && tasks?.length === 0 && <p className={styles.empty}>{emptyText}</p>}
        {!loadError && tasks && tasks.length > 0 && (
          <ul className={styles.rows}>
            {tasks.map((task) => {
              const busy = busyId === task.id
              const own = task.assignee_ref === `user:${viewerId}`
              const waiting = task.awaiting_acceptance === true
              const accepting = view === 'accept'
              const sopId = sopLinkEnabled ? sopIdForPilotSource(task.source_kind) : null
              const canSubmit = task.needs_acceptance === true && own && task.status === 'in_progress' && !waiting
              return (
                <li key={task.id} className={styles.row}>
                  <div className={styles.rowMain}>
                    <h3 className={styles.title}>{task.title_vi}</h3>
                    {task.note_vi && <p className={styles.note}>{task.note_vi}</p>}
                    {waiting && task.outcome_vi && <p className={styles.note}>Kết quả nộp: {task.outcome_vi}</p>}
                    <div className={styles.meta}>
                      <span className={styles.badge}>{sourceLabel(task.source_kind)}</span>
                      <span className={isOverdue(task.due_date, task.status, today) ? styles.overdue : undefined}>
                        Hạn {formatDueDate(task.due_date)}{isOverdue(task.due_date, task.status, today) ? ' (quá hạn)' : ''}
                      </span>
                      {scope === 'all' && !accepting && <span>Giao cho {task.assignee_name}</span>}
                      {accepting && <span>Người nộp: {task.assignee_name}</span>}
                      {task.source_ref && <Link href={task.source_ref.href} className={`${styles.link} ${styles.metaLink}`}>{sourceLinkLabel(task.source_ref.kind)}</Link>}
                      {sopId && (
                        <Link href={`/${role}/tasks/sop/${sopId}`} className={`${styles.link} ${styles.metaLink}`}>Xem quy trình mẫu</Link>
                      )}
                      {task.conversation_href && task.source_ref?.kind !== 'conversation' && task.conversation_href !== task.source_ref?.href && (
                        <Link href={task.conversation_href} className={`${styles.link} ${styles.metaLink}`}>Mở hội thoại</Link>
                      )}
                    </div>
                    {scope === 'all' && !accepting && task.no_acceptor === true && (
                      <p className={styles.warn}>Chưa ai có thể nghiệm thu việc này lúc này.</p>
                    )}
                    {scope === 'all' && !accepting && task.no_acceptor !== true && task.acceptance_degraded === true && (
                      <p className={styles.note}>Đang do trưởng HTX nghiệm thu tạm: chưa có người phụ trách hoặc người dự phòng đang hoạt động.</p>
                    )}
                  </div>
                  <div className={styles.rowSide}>
                    <span className={`${styles.pill} ${PILL_CLASS[task.status]}`}>{STATUS_LABEL[task.status]}</span>
                    {!accepting && waiting && <span className={styles.waiting}>Đã nộp, đang chờ nghiệm thu</span>}
                    {accepting && !own && (
                      <>
                        <Button size="sm" isLoading={busy} onClick={() => act(task, 'accept')}>Nghiệm thu</Button>
                        <Button variant="secondary" size="sm" disabled={busy} onClick={() => setDialog({ kind: 'reject', task })}>Trả lại</Button>
                      </>
                    )}
                    {!accepting && task.status === 'open' && own && (
                      <Button variant="secondary" size="sm" disabled={busy} onClick={() => act(task, 'start')}>Bắt đầu</Button>
                    )}
                    {!accepting && task.status !== 'done' && !task.needs_acceptance && (
                      handoverEnabled
                        ? <Button size="sm" disabled={busy} onClick={() => setDialog({ kind: 'done', task })}>Xong</Button>
                        : <Button size="sm" isLoading={busy} onClick={() => act(task, 'done')}>Xong</Button>
                    )}
                    {!accepting && canSubmit && (
                      <Button size="sm" disabled={busy} onClick={() => setDialog({ kind: 'submit', task })}>Nộp kết quả</Button>
                    )}
                    {!accepting && isManager && task.status !== 'done' && (
                      <Button variant="secondary" size="sm" disabled={busy} onClick={() => setReassigning(task)}>Giao lại</Button>
                    )}
                  </div>
                  {rowError?.id === task.id && <p role="alert" className={`${styles.error} ${styles.rowError}`}>{rowError.message}</p>}
                </li>
              )
            })}
          </ul>
        )}
        {reassigning && (
          <ReassignDialog
            task={reassigning}
            handoverEnabled={handoverEnabled}
            onClose={() => setReassigning(null)}
            onSubmit={(ref, reasonCode) => reassign(reassigning, ref, reasonCode)}
          />
        )}
        {dialog?.kind === 'done' && (
          <TaskTextDialog
            task={dialog.task}
            title="Xong việc"
            label="Kết quả"
            submitLabel="Xong việc"
            counter
            onClose={() => setDialog(null)}
            onSubmit={(text) => sendText(dialog.task, 'done', { outcome_vi: text })}
          />
        )}
        {dialog?.kind === 'submit' && (
          <TaskTextDialog
            task={dialog.task}
            title="Nộp kết quả"
            label="Kết quả đối chiếu"
            submitLabel="Nộp kết quả"
            onClose={() => setDialog(null)}
            onSubmit={(text) => sendText(dialog.task, 'submit', { outcome_vi: text })}
          />
        )}
        {dialog?.kind === 'reject' && (
          <TaskTextDialog
            task={dialog.task}
            title="Trả lại việc"
            label="Lý do trả lại"
            submitLabel="Trả lại việc"
            onClose={() => setDialog(null)}
            onSubmit={(text) => sendText(dialog.task, 'reject', { reason_vi: text })}
          />
        )}
      </section>
      {isManager && handoverEnabled && <OrphanTasksSection onChanged={() => void refresh()} />}
    </>
  )
}
