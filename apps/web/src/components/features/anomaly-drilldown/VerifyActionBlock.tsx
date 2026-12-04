// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import type { Hypothesis } from '@/domain/anomaly/drilldown'
import { vnDayOf } from '@/domain/shared/local-day'
import { redirectToLogin } from '@/lib/api/redirect-to-login'
import { STATUS_LABEL } from '@/components/features/staff-tasks/task-format'
import { OWNER_ROLE_LABEL, shiftDay } from './drilldown-format'
import styles from './anomaly-drilldown.module.css'

type ViewerRole = 'manager' | 'accountant' | 'officer'

/** The `action` field that `GET /api/anomaly/drilldown` adds to a hypothesis answer (app/api/anomaly/drilldown/route.ts); the domain type does not carry it. */
export interface VerifyAction {
  proposal_status: string
  task: { id: string; status: string; href: string; assignee_name?: string } | null
}
export type HypothesisWithAction = Hypothesis & { action?: VerifyAction | null }
type TaskView = NonNullable<VerifyAction['task']>

const DEFAULT_DUE_DAYS = 3
const MAX_DUE_DAYS = 60
const DUE_PROBLEM_ID = 'anomaly-verify-due-problem'
const DIRECTORY_DOWN = 'Chưa hỏi được danh sách thành viên. Vui lòng thử lại sau.'
const REFUSED = 'Chưa mở được việc kiểm chứng. Vui lòng kiểm tra lại.'
const SUBMIT_FAILED = 'Chưa mở được việc kiểm chứng. Vui lòng thử lại sau.'
const FORBIDDEN = 'Vai của bạn không mở được việc kiểm chứng.'
const NOT_OPEN = 'Tính năng này chưa mở.'

type Assignee = { ref: string; name: string }
type Directory =
  | { kind: 'loading' }
  | { kind: 'failed'; message: string; retry: boolean }
  | { kind: 'ready'; ownerRole: keyof typeof OWNER_ROLE_LABEL; people: Assignee[] }

function dueProblem(day: string, today: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) return 'Chọn ngày hạn hoàn thành.'
  if (day < today) return 'Hạn hoàn thành không được trước hôm nay.'
  if (day > shiftDay(today, MAX_DUE_DAYS)) return `Hạn hoàn thành tối đa ${MAX_DUE_DAYS} ngày kể từ hôm nay.`
  return null
}

async function serverMessage(response: Response): Promise<string | null> {
  const json = await response.json().catch(() => null)
  return typeof json?.error?.message === 'string' ? json.error.message : null
}

/** One GET for the people who may take this task. Nothing is stored in the browser. */
async function loadDirectory(signal: string): Promise<Directory> {
  let response: Response
  try {
    response = await fetch(`/api/anomaly/drilldown/assignees?signal=${encodeURIComponent(signal)}`)
  } catch {
    return { kind: 'failed', message: DIRECTORY_DOWN, retry: true }
  }
  // As the panel does: a signed-out user leaves for login and this request never settles.
  if (response.status === 401) {
    redirectToLogin()
    return new Promise<Directory>(() => undefined)
  }
  if (response.status === 403) return { kind: 'failed', message: FORBIDDEN, retry: false }
  if (response.status === 404) return { kind: 'failed', message: NOT_OPEN, retry: false }
  if (!response.ok) return { kind: 'failed', message: DIRECTORY_DOWN, retry: true }
  try {
    const data = (await response.json())?.data
    const people = data?.assignees
    const wellFormed = Array.isArray(people) && people.every((person) => typeof person?.ref === 'string' && typeof person?.name === 'string')
    if (!wellFormed || (data.owner_role !== 'accountant' && data.owner_role !== 'officer')) return { kind: 'failed', message: DIRECTORY_DOWN, retry: true }
    return { kind: 'ready', ownerRole: data.owner_role, people: people.map(({ ref, name }: Assignee) => ({ ref, name })) }
  } catch {
    return { kind: 'failed', message: DIRECTORY_DOWN, retry: true }
  }
}

function TaskState({ task, role, sentenceRef }: { task: TaskView; role: ViewerRole; sentenceRef: React.RefObject<HTMLParagraphElement> }) {
  const statusText = (STATUS_LABEL as Record<string, string>)[task.status] ?? task.status
  return (
    <>
      <p ref={sentenceRef} tabIndex={-1} className={styles.text}>Đã có việc kiểm chứng cho kỳ này.</p>
      <p className={styles.text}>Trạng thái: {statusText}.</p>
      {role === 'manager' && task.assignee_name && <p className={styles.text}>Người phụ trách: {task.assignee_name}</p>}
      <Link href={task.href} className={styles.link}>Mở Việc của tôi</Link>
    </>
  )
}

/** "Gợi ý việc kiểm chứng": the description, the task when there is one, and for a manager the form that opens it. Keyed by the hypothesis id so a new answer starts clean. */
export function VerifyActionBlock({ data, role }: { data: HypothesisWithAction; role: ViewerRole }) {
  const description = data.verification_action
  const signal = data.kpi_id
  const [made, setMade] = useState<{ task: TaskView | null } | null>(null)
  const [open, setOpen] = useState(false)
  const [directory, setDirectory] = useState<Directory>({ kind: 'loading' })
  const [assignee, setAssignee] = useState('')
  const [due, setDue] = useState(() => shiftDay(vnDayOf(new Date()), DEFAULT_DUE_DAYS))
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [announce, setAnnounce] = useState('')
  // A press while a request is open is ignored. A ref, not state: two presses in one tick both see the ref before React re-renders.
  const inFlight = useRef(false)
  const openButton = useRef<HTMLButtonElement>(null)
  const stateSentence = useRef<HTMLParagraphElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const latestList = useRef(0)
  const focusAfter = useRef<'button' | 'sentence' | 'form' | null>(null)

  useEffect(() => {
    if (focusAfter.current === 'button') openButton.current?.focus()
    if (focusAfter.current === 'sentence') stateSentence.current?.focus()
    if (focusAfter.current === 'form') form.current?.focus()
    focusAfter.current = null
  })

  if (!description) return null

  const action: { task: TaskView | null } | null = made ?? (data.action ? { task: data.action.task } : null)
  const today = vnDayOf(new Date())
  const problem = dueProblem(due, today)
  const canOpen = role === 'manager' && data.state === 'ok'

  async function fetchDirectory() {
    // Only the latest list request may set the state: an older answer arriving late is dropped.
    const request = ++latestList.current
    setDirectory({ kind: 'loading' })
    const answer = await loadDirectory(signal)
    if (request === latestList.current) setDirectory(answer)
  }

  function openForm() {
    setOpen(true)
    setError('')
    focusAfter.current = 'form'
    void fetchDirectory()
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (inFlight.current || assignee === '' || dueProblem(due, vnDayOf(new Date())) !== null) return
    inFlight.current = true
    setSending(true)
    setError('')
    try {
      const { from, to } = data.observed.window
      let response: Response
      try {
        response = await fetch('/api/anomaly/drilldown/actions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ signal, from, to, assignee_ref: assignee, due_date: due }),
        })
      } catch {
        setError(SUBMIT_FAILED)
        return
      }
      if (response.status === 401) {
        redirectToLogin()
        return
      }
      if (response.status === 200 || response.status === 201) {
        const body = await response.json().catch(() => null)
        if (!body?.data || !('task' in body.data)) {
          setError(SUBMIT_FAILED)
          return
        }
        const task = body.data.task
        const name = directory.kind === 'ready' ? directory.people.find((person) => person.ref === assignee)?.name : undefined
        setMade({ task: task ? { id: task.id, status: task.status, href: '/manager/tasks', assignee_name: name } : null })
        setOpen(false)
        setAnnounce('Đã mở việc kiểm chứng.')
        focusAfter.current = 'sentence'
        return
      }
      if (response.status === 400 || response.status === 422) setError((await serverMessage(response)) ?? REFUSED)
      else if (response.status === 409) setError('Một yêu cầu khác cho kỳ này đang được xử lý. Vui lòng thử lại sau ít phút.')
      else if (response.status === 503) setError(DIRECTORY_DOWN)
      else if (response.status === 403) setError(FORBIDDEN)
      else if (response.status === 404) setError(NOT_OPEN)
      else setError(SUBMIT_FAILED)
    } finally {
      inFlight.current = false
      setSending(false)
    }
  }

  return (
    <section className={styles.block} aria-labelledby="anomaly-verify-title">
      <h3 id="anomaly-verify-title" className={styles.blockTitle}>Gợi ý việc kiểm chứng</h3>
      <p className={styles.text}>{description.title_vi}</p>
      <p className={styles.note}>Vai phụ trách gợi ý: {OWNER_ROLE_LABEL[description.owner_role]}.</p>
      {/* Always in the tree: a status region that appears with its text is not announced. */}
      <p role="status" className={styles.status}>{announce}</p>

      {action?.task && <TaskState task={action.task} role={role} sentenceRef={stateSentence} />}
      {action && !action.task && <p ref={stateSentence} tabIndex={-1} className={styles.text}>Yêu cầu mở việc kiểm chứng đang chờ xử lý.</p>}

      {!action && !canOpen && (
        <p className={styles.note}>
          {role === 'manager'
            ? 'Đây chỉ là mô tả. Chưa đủ dữ liệu để mở việc kiểm chứng cho kỳ này.'
            : 'Đây chỉ là mô tả. Trưởng hợp tác xã mở được việc kiểm chứng từ màn hình này.'}
        </p>
      )}
      {!action && canOpen && !open && (
        <div><button ref={openButton} type="button" className={styles.primaryButton} onClick={openForm}>Mở việc kiểm chứng</button></div>
      )}

      {!action && canOpen && open && (
        <form ref={form} tabIndex={-1} aria-label="Mở việc kiểm chứng" className={styles.verifyForm} onSubmit={(event) => void submit(event)}>
          {/* Always in the tree while the form is open, so its text is announced when it changes. */}
          <p role="status" className={styles.status}>{directory.kind === 'loading' ? 'Đang tải danh sách người phụ trách...' : ''}</p>
          {directory.kind === 'failed' && (
            <div role="alert" className={styles.failure}>
              <p className={styles.failureText}>{directory.message}</p>
              {directory.retry && <button type="button" className={styles.secondaryButton} onClick={() => { focusAfter.current = 'form'; void fetchDirectory() }}>Thử lại</button>}
            </div>
          )}
          {directory.kind === 'ready' && directory.people.length === 0 && (
            <p className={styles.note}>Chưa có {OWNER_ROLE_LABEL[directory.ownerRole]} nào đang hoạt động để nhận việc này.</p>
          )}
          {directory.kind === 'ready' && directory.people.length > 0 && (
            <>
              <div className={styles.field}>
                <label htmlFor="anomaly-verify-assignee">Người phụ trách</label>
                <select id="anomaly-verify-assignee" className={styles.input} value={assignee} onChange={(event) => setAssignee(event.target.value)}>
                  <option value="" disabled>Chọn người phụ trách</option>
                  {directory.people.map((person) => <option key={person.ref} value={person.ref}>{person.name}</option>)}
                </select>
              </div>
              <div className={styles.field}>
                <label htmlFor="anomaly-verify-due">Hạn hoàn thành</label>
                <input
                  id="anomaly-verify-due" type="date" className={styles.input} value={due} min={today} max={shiftDay(today, MAX_DUE_DAYS)}
                  aria-invalid={problem !== null ? 'true' : undefined} aria-describedby={DUE_PROBLEM_ID} onChange={(event) => setDue(event.target.value)}
                />
              </div>
              <p id={DUE_PROBLEM_ID} role="alert" className={styles.problem}>{problem ?? ''}</p>
              <p className={styles.note}>Tên việc và điều kiện hoàn thành do hệ thống đặt theo số của kỳ này. Bạn chỉ chọn người phụ trách và hạn.</p>
            </>
          )}
          <p role="alert" className={styles.problem}>{error}</p>
          <div className={styles.buttonRow}>
            {directory.kind === 'ready' && directory.people.length > 0 && (
              <button type="submit" className={styles.primaryButton} disabled={assignee === '' || problem !== null} aria-disabled={sending ? 'true' : undefined}>Giao việc</button>
            )}
            <button type="button" className={styles.secondaryButton} aria-disabled={sending ? 'true' : undefined}
              onClick={() => { if (inFlight.current) return; setOpen(false); setError(''); focusAfter.current = 'button' }}>Hủy</button>
          </div>
        </form>
      )}
    </section>
  )
}
