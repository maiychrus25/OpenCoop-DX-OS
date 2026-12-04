// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import Link from 'next/link'
import React, { useId, useRef, useState } from 'react'
import type { JourneyChoices } from '@/application/dx-journey/DxJourneyService'
import { Button } from '@/components/ui/Button'
import kit from '@/components/features/farmer-web/kit.module.css'
import { STATUS_LABEL } from '@/components/features/staff-tasks/task-format'
import { personLabel, REREAD_CODES, refusalSentence } from './journey-format'
import type { Submit, SubmitResult } from './DxJourneyForms'
import styles from './dx-journey.module.css'

type Refused = Extract<SubmitResult, { ok: false }>

/** The backup choice "Không có": a real choice that sends `backupUserId: null`. */
const NO_BACKUP = 'none'

function SelectField({ label, value, disabled, onChange, children }: { label: string; value: string; disabled?: boolean; onChange: (v: string) => void; children: React.ReactNode }) {
  const id = useId()
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>{label}</label>
      <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={`${kit.inp} ${styles.input}`}>
        {children}
      </select>
    </div>
  )
}

/**
 * The quick win: one owner, an optional backup, one goal of the adopted plan and one open task of that goal. Every choice comes
 * from the choices read; the server still judges the write and its refusal is shown next to the form.
 */
export function QuickWinForm({ choices, submit }: { choices: JourneyChoices; submit: Submit }) {
  // The choices can be replaced by a re-read: a choice the current choices no longer offer counts as not chosen.
  const [ownerChoice, setOwnerChoice] = useState('')
  const [backupChoice, setBackupChoice] = useState(NO_BACKUP)
  const [goalChoice, setGoalChoice] = useState('')
  const [taskChoice, setTaskChoice] = useState('')
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<Refused | null>(null)
  const inFlight = useRef(false)

  const ownerId = choices.people.some((p) => p.userId === ownerChoice) ? ownerChoice : ''
  const backupId = choices.people.some((p) => p.userId === backupChoice) && backupChoice !== ownerId ? backupChoice : NO_BACKUP
  const goalKey = (choices.goals ?? []).some((g) => g.key === goalChoice) ? goalChoice : ''
  const tasks = choices.tasks.filter((t) => t.goalKey === goalKey)
  const taskId = tasks.some((t) => t.id === taskChoice) ? taskChoice : ''
  const ready = ownerId !== '' && goalKey !== '' && taskId !== ''

  // The backup is never the owner: choosing the backup as owner clears the backup.
  const chooseOwner = (id: string) => {
    setOwnerChoice(id)
    if (backupChoice === id) setBackupChoice(NO_BACKUP)
  }
  // A task belongs to one goal: changing the goal clears the chosen task, so going back to the goal does not bring it back.
  const chooseGoal = (key: string) => {
    setGoalChoice(key)
    setTaskChoice('')
  }

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (inFlight.current || busy || !ready) return
    inFlight.current = true
    setBusy(true)
    setRefused(null)
    try {
      const result = await submit({
        stage: 'quick_win',
        ownerUserId: ownerId,
        backupUserId: backupId === NO_BACKUP ? null : backupId,
        goalKey,
        nextActionTaskId: taskId,
      })
      // A stage or conflict refusal is shown by the panel, which reads the journey again.
      if (!result.ok && !REREAD_CODES.has(result.code)) setRefused(result)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  return (
    <form className={styles.form} onSubmit={onSubmit} aria-label="Ghi việc thắng nhanh">
      <SelectField label="Người phụ trách" value={ownerId} onChange={chooseOwner}>
        <option value="">Chọn người phụ trách</option>
        {choices.people.map((p) => <option key={p.userId} value={p.userId}>{personLabel(p.name, p.role)}</option>)}
      </SelectField>

      <SelectField label="Người dự phòng" value={backupId} onChange={setBackupChoice}>
        <option value={NO_BACKUP}>Không có</option>
        {choices.people.filter((p) => p.userId !== ownerId).map((p) => <option key={p.userId} value={p.userId}>{personLabel(p.name, p.role)}</option>)}
      </SelectField>

      <SelectField label="Mục tiêu" value={goalKey} onChange={chooseGoal}>
        <option value="">Chọn mục tiêu</option>
        {(choices.goals ?? []).map((g) => <option key={g.key} value={g.key}>{g.labelVi}</option>)}
      </SelectField>

      {goalKey !== '' && tasks.length === 0 && (
        <p className={styles.note}>
          Chưa có việc đang mở gắn với mục tiêu này. Tạo việc ở màn hình Việc rồi quay lại.{' '}
          <Link href="/manager/tasks" className={styles.link}>Mở màn hình Việc</Link>
        </p>
      )}
      {goalKey !== '' && tasks.length > 0 && (
        <SelectField label="Việc tiếp theo" value={taskId} onChange={setTaskChoice}>
          <option value="">Chọn việc</option>
          {tasks.map((t) => <option key={t.id} value={t.id}>{`${t.titleVi} — ${t.assigneeName}, ${STATUS_LABEL[t.status]}`}</option>)}
        </SelectField>
      )}
      {choices.tasksPartial && <p className={styles.hint}>Chỉ có 200 việc đầu tiên được hiện ở đây.</p>}

      {refused && <p role="alert" className={styles.error}>{refusalSentence(refused.code)}</p>}
      <div className={styles.actions}>
        <Button type="submit" size="md" disabled={!ready || busy} isLoading={busy}>Ghi việc thắng nhanh</Button>
      </div>
    </form>
  )
}
