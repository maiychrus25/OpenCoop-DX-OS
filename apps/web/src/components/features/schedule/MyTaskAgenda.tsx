// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import Link from 'next/link'
import React from 'react'
import useSWR from 'swr'
import { CircleAlert } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { fetchJson, LOAD_FAILED_MESSAGE } from '@/lib/api/fetch-json'
import { formatDueDate, isOverdue, STATUS_LABEL } from '@/components/features/staff-tasks/task-format'
import type { StaffTaskItem } from '@/components/features/staff-tasks/types'
import { groupAgenda, vietnamDayKey } from './agenda-model'
import styles from './MyTaskAgenda.module.css'

/** The API returns at most this many tasks; a full page may be cut short. */
const LIST_LIMIT = 200
const TASKS_URL = '/api/staff-tasks?scope=mine'

async function loadTasks(url: string): Promise<StaffTaskItem[]> {
  const body = await fetchJson<{ tasks: StaffTaskItem[] }>(url)
  if (!Array.isArray(body?.tasks)) throw new Error(LOAD_FAILED_MESSAGE)
  return body.tasks
}

export function MyTaskAgenda({ role }: { role: 'manager' | 'officer' }) {
  const { data, error, mutate } = useSWR(TASKS_URL, loadTasks)
  const tasksHref = `/${role}/tasks`
  const today = vietnamDayKey(new Date())
  const sections = data ? groupAgenda(data, today) : []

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

      {data && sections.length === 0 && (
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
                    {task.awaiting_acceptance && <span>Đã nộp, đang chờ nghiệm thu</span>}
                    <span className={overdue ? styles.overdue : undefined}>
                      {overdue && <CircleAlert size={14} aria-hidden="true" className={styles.icon} />}
                      Hạn {formatDueDate(task.due_date)}{overdue ? ' (quá hạn)' : ''}
                    </span>
                  </div>
                  <Link href={tasksHref} className={styles.link}>Mở việc</Link>
                </li>
              )
            })}
          </ul>
        </section>
      ))}

      {data && data.length === LIST_LIMIT && (
        <p className={styles.note}>
          Danh sách có thể chưa đủ. <Link href={tasksHref} className={styles.link}>Mở việc</Link> để xem đầy đủ.
        </p>
      )}
    </section>
  )
}
