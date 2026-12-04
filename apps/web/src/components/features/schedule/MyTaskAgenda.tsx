// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import Link from 'next/link'
import React, { useEffect, useState } from 'react'
import useSWR from 'swr'
import { CircleAlert } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { fetchJson, LOAD_FAILED_MESSAGE } from '@/lib/api/fetch-json'
import { formatDueDate, isOverdue, STATUS_LABEL } from '@/components/features/staff-tasks/task-format'
import type { StaffTaskItem } from '@/components/features/staff-tasks/types'
import { addDays, groupAgenda, vietnamDayKey } from './agenda-model'
import styles from './MyTaskAgenda.module.css'

/** The API returns at most this many tasks; a full page may be cut short. */
const LIST_LIMIT = 200
const TASKS_URL = '/api/staff-tasks?scope=mine'

/** The same words the to-task form uses for these values. */
const PRIORITY_LABEL: Record<NonNullable<StaffTaskItem['priority']>, string> = {
  must: 'Phải làm',
  should: 'Nên làm',
  could: 'Có thể làm',
  wont: 'Chưa làm đợt này',
}

async function loadTasks(url: string): Promise<StaffTaskItem[]> {
  const body = await fetchJson<{ tasks: StaffTaskItem[] }>(url)
  if (!Array.isArray(body?.tasks)) throw new Error(LOAD_FAILED_MESSAGE)
  return body.tasks
}

/** Milliseconds until the next Vietnam midnight, plus a second so the timer never fires before the day has changed. */
function msUntilNextVietnamMidnight(now: Date): number {
  return Date.parse(`${addDays(vietnamDayKey(now), 1)}T00:00:00+07:00`) - now.getTime() + 1000
}

export function MyTaskAgenda({ role }: { role: 'manager' | 'officer' }) {
  const { data, error, mutate } = useSWR(TASKS_URL, loadTasks)
  const [today, setToday] = useState(() => vietnamDayKey(new Date()))
  // The day is re-read at each Vietnam midnight, so a page left open does not keep yesterday's grouping.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const tick = () => {
      const now = new Date()
      setToday(vietnamDayKey(now))
      timer = setTimeout(tick, msUntilNextVietnamMidnight(now))
    }
    timer = setTimeout(tick, msUntilNextVietnamMidnight(new Date()))
    return () => clearTimeout(timer)
  }, [])

  const tasksHref = `/${role}/tasks`
  // As the tasks screen does: a failed load shows only the error and its retry, not the list it replaced.
  const tasks = error ? undefined : data
  const sections = tasks ? groupAgenda(tasks, today) : []

  return (
    <section className={styles.agenda} aria-labelledby="my-task-agenda-title">
      <h2 id="my-task-agenda-title" className={styles.heading}>Việc của tôi theo ngày</h2>

      {error && (
        <div className={styles.state}>
          <p role="alert" className={styles.error}>{LOAD_FAILED_MESSAGE}</p>
          <Button variant="secondary" size="sm" className={styles.touch} onClick={() => void mutate()}>Thử lại</Button>
        </div>
      )}

      {!error && !data && <p role="status" className={styles.loading}>Đang tải việc...</p>}

      {tasks && sections.length === 0 && (
        <div className={styles.state}>
          <p className={styles.empty}>Chưa có việc nào đang mở.</p>
          <Link href={tasksHref} className={styles.link}>Mở việc</Link>
        </div>
      )}

      {sections.map((section) => (
        <section key={section.id} className={styles.group}>
          <h3 id={`my-task-agenda-${section.id}`} className={styles.groupTitle}>{section.label}</h3>
          <ul className={styles.rows} aria-labelledby={`my-task-agenda-${section.id}`}>
            {section.tasks.map((task) => {
              const overdue = isOverdue(task.due_date, task.status, today)
              return (
                <li key={task.id} className={styles.row}>
                  <p className={styles.title}>{task.title_vi}</p>
                  <div className={styles.meta}>
                    <span>{STATUS_LABEL[task.status]}</span>
                    {task.priority && <span>Ưu tiên: {PRIORITY_LABEL[task.priority]}</span>}
                    {task.awaiting_acceptance && <span>Đã nộp, đang chờ nghiệm thu</span>}
                    <span className={overdue ? styles.overdue : undefined}>
                      {overdue && <CircleAlert size={14} aria-hidden="true" className={styles.icon} />}
                      Hạn {formatDueDate(task.due_date)}{overdue ? ' (quá hạn)' : ''}
                    </span>
                  </div>
                  <Link href={tasksHref} aria-label={`Mở việc: ${task.title_vi}`} className={styles.link}>Mở việc</Link>
                </li>
              )
            })}
          </ul>
        </section>
      ))}

      {tasks && tasks.length === LIST_LIMIT && (
        <p className={styles.note}>
          Danh sách có thể chưa đủ. <Link href={tasksHref} className={styles.link}>Mở việc</Link> để xem đầy đủ.
        </p>
      )}
    </section>
  )
}
