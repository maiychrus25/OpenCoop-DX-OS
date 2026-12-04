// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import kit from '@/components/features/farmer-web/kit.module.css'
import type { HandoverReasonCode } from '@/domain/agent/ports/StaffTaskRepository'
import { fetchJson, LOAD_FAILED_MESSAGE } from '@/lib/api/fetch-json'
import { BulkReassignDialog } from './BulkReassignDialog'
import { ReassignDialog } from './ReassignDialog'
import { formatDueDate, ORPHAN_REASON_LABEL } from './task-format'
import styles from './staff-tasks.module.css'
import type { OrphanTaskItem } from './types'

const ACTION_FAILED = 'Không thực hiện được. Vui lòng thử lại.'

interface Person { ref: string; name: string; count: number }

/** People who left with two or more unfinished tasks get one bulk action; a single task keeps its own "Giao lại". */
function leftPeople(tasks: OrphanTaskItem[]): Person[] {
  const byRef = new Map<string, Person>()
  for (const task of tasks) {
    if (task.orphan_reason !== 'assignee_inactive') continue
    const person = byRef.get(task.assignee_ref) ?? { ref: task.assignee_ref, name: task.assignee_name, count: 0 }
    person.count += 1
    byRef.set(task.assignee_ref, person)
  }
  return Array.from(byRef.values()).filter((p) => p.count >= 2)
}

/** Tasks nobody can move (manager only, switch on): read from `GET /api/staff-tasks/orphans`, re-read after every handover. */
export function OrphanTasksSection() {
  const [tasks, setTasks] = useState<OrphanTaskItem[] | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [retryKey, setRetryKey] = useState(0)
  const [success, setSuccess] = useState('')
  const [actionError, setActionError] = useState('')
  const [reassigning, setReassigning] = useState<OrphanTaskItem | null>(null)
  const [bulk, setBulk] = useState<Person | null>(null)
  const latest = useRef(0)

  /** The fresh list, or null when it failed (then the error box shows alone). */
  const read = useCallback(async (): Promise<OrphanTaskItem[] | null> => {
    const mine = ++latest.current
    try {
      const body = await fetchJson<{ orphans: OrphanTaskItem[] }>('/api/staff-tasks/orphans')
      if (latest.current !== mine) return null
      setTasks(body.orphans)
      setLoadError(false)
      return body.orphans
    } catch {
      if (latest.current === mine) setLoadError(true)
      return null
    }
  }, [])

  useEffect(() => {
    setTasks(null)
    read()
  }, [read, retryKey])

  async function reassignOne(task: OrphanTaskItem, assigneeRef: string, reasonCode?: HandoverReasonCode): Promise<string | null> {
    setSuccess('')
    setActionError('')
    try {
      const response = await fetch(`/api/staff-tasks/${task.id}/reassign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignee_ref: assigneeRef, reason_code: reasonCode }),
      })
      if (!response.ok) {
        const json = await response.json().catch(() => null)
        return json?.error?.message || ACTION_FAILED
      }
      setReassigning(null)
      setSuccess('Đã giao lại việc.')
      await read()
      return null
    } catch {
      return ACTION_FAILED
    }
  }

  const people = tasks ? leftPeople(tasks) : []

  return (
    <section className={kit.pn} aria-labelledby="orphan-task-title">
      <div className={kit.ph}>
        <h2 id="orphan-task-title">Việc chưa có người phụ trách</h2>
      </div>
      <p className={styles.sectionText}>Việc của người đã rời HTX, và việc chờ nghiệm thu mà chưa ai nghiệm thu được. Giao lại để việc tiếp tục.</p>
      {success && <p role="status" className={styles.sectionText}>{success}</p>}
      {actionError && <p role="alert" className={`${styles.error} ${styles.stateBox}`}>{actionError}</p>}
      {loadError && (
        <div className={styles.stateBox}>
          <p role="alert" className={styles.error}>{LOAD_FAILED_MESSAGE}</p>
          <Button variant="secondary" size="sm" onClick={() => setRetryKey((key) => key + 1)}>Thử lại</Button>
        </div>
      )}
      {!loadError && tasks === null && <p role="status" className={styles.liveRegion}>Đang tải việc...</p>}
      {!loadError && tasks?.length === 0 && <p className={styles.empty}>Không có việc nào bị bỏ lại.</p>}
      {!loadError && tasks && tasks.length > 0 && (
        <>
          {people.map((person) => (
            <div key={person.ref} className={styles.bulkBar}>
              <p className={styles.bulkText}>{person.name} đã rời HTX, còn {person.count} việc</p>
              <Button variant="secondary" size="sm" onClick={() => setBulk(person)}>{`Giao tất cả việc của ${person.name} cho ...`}</Button>
            </div>
          ))}
          <ul className={styles.rows}>
            {tasks.map((task) => (
              <li key={task.id} className={styles.row}>
                <div className={styles.rowMain}>
                  <h3 className={styles.title}>{task.title_vi}</h3>
                  <div className={styles.meta}>
                    <span>Giao cho {task.assignee_name}</span>
                    <span>Hạn {formatDueDate(task.due_date)}</span>
                  </div>
                  <p className={styles.warn}>{ORPHAN_REASON_LABEL[task.orphan_reason]}</p>
                </div>
                <div className={styles.rowSide}>
                  <Button variant="secondary" size="sm" onClick={() => setReassigning(task)}>Giao lại</Button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {reassigning && (
        <ReassignDialog
          task={reassigning}
          handoverEnabled
          onClose={() => setReassigning(null)}
          onSubmit={(ref, reasonCode) => reassignOne(reassigning, ref, reasonCode)}
        />
      )}
      {bulk && (
        <BulkReassignDialog
          from={{ ref: bulk.ref, name: bulk.name }}
          count={bulk.count}
          onClose={() => setBulk(null)}
          onDone={(summary) => {
            setBulk(null)
            setSuccess(summary)
            setActionError('')
            read()
          }}
        />
      )}
    </section>
  )
}
