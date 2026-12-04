// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import kit from '@/components/features/farmer-web/kit.module.css'
import type { DataProvenance } from '@/domain/shared/data-provenance'
import { DECISION_LABEL, dataStatusLabel, reasonText, REREAD_CODES, refusalSentence, remedyText } from './journey-format'
import styles from './dx-journey.module.css'

export type SubmitResult = { ok: true } | { ok: false; code: string; reasons: string[]; remedy: string | null }
export type Submit = (body: Record<string, unknown>) => Promise<SubmitResult>
export type Person = { id: string; name: string; role: string }
type Refused = Extract<SubmitResult, { ok: false }>

const DATA_STATUSES: DataProvenance[] = ['real', 'synthetic', 'insufficient_evidence']
const PAIN_LIMITS = { painVi: 300, metricNameVi: 120, metricUnit: 20, metricSourceVi: 120, stopCriteriaVi: 300 } as const
const REVIEW_NOTE_MAX = 300

/** The refusal of a write, shown inside its form with role="alert"; the form stays open with what was typed. */
function RefusalAlert({ refused }: { refused: Refused }) {
  if (refused.code !== 'GROWTH_GATE_CLOSED') return <p role="alert" className={styles.error}>{refusalSentence(refused.code)}</p>
  return (
    <div role="alert" className={styles.error}>
      <p>Chưa mở rộng được: cổng tăng trưởng đang đóng.</p>
      {refused.reasons.length > 0 && (
        <ul className={styles.plainList}>
          {refused.reasons.map((reason) => <li key={reason}>{reasonText(reason)}</li>)}
        </ul>
      )}
      {refused.remedy && <p>{remedyText(refused.remedy)}</p>}
    </div>
  )
}

function TextField({ label, value, max, multiline, onChange }: { label: string; value: string; max: number; multiline?: boolean; onChange: (v: string) => void }) {
  const id = useId()
  const hintId = `${id}-hint`
  const length = value.trim().length
  const common = { id, value, 'aria-describedby': hintId, onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(e.target.value), className: multiline ? styles.textarea : `${kit.inp} ${styles.input}` }
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>{label}</label>
      {multiline ? <textarea {...common} rows={3} /> : <input type="text" {...common} />}
      <span id={hintId} className={styles.hint}>Tối đa {max} ký tự, đã nhập {length}</span>
    </div>
  )
}

function NumberField({ label, value, unit, disabled, hint, onChange }: { label: string; value: string; unit: string; disabled?: boolean; hint?: string; onChange: (v: string) => void }) {
  const id = useId()
  const hintId = `${id}-hint`
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>{label}{unit && ` (${unit})`}</label>
      <input id={id} type="number" inputMode="decimal" step="any" value={value} disabled={disabled} aria-describedby={hintId} onChange={(e) => onChange(e.target.value)} className={`${kit.inp} ${styles.input}`} />
      <span id={hintId} className={styles.hint}>{hint}</span>
    </div>
  )
}

function StatusSelect({ value, onChange }: { value: DataProvenance; onChange: (v: DataProvenance) => void }) {
  const id = useId()
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>Loại số liệu</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value as DataProvenance)} className={`${kit.inp} ${styles.input}`}>
        {DATA_STATUSES.map((s) => <option key={s} value={s}>{dataStatusLabel(s)}</option>)}
      </select>
    </div>
  )
}

/** Assessment: a confirm step only; the server reads the cooperative's latest self-assessment. */
export function AssessmentForm({ blocked, submit }: { blocked: boolean; submit: Submit }) {
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const [refused, setRefused] = useState<Refused | null>(null)
  async function onSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (inFlight.current || busy || blocked) return
    inFlight.current = true
    setBusy(true)
    setRefused(null)
    try {
      const result = await submit({ stage: 'assessment' })
      // A stage or conflict refusal is shown by the panel, which reads the journey again.
      if (!result.ok && !REREAD_CODES.has(result.code)) setRefused(result)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }
  return (
    <form className={styles.form} onSubmit={onSubmit}>
      <p className={styles.hint}>Bước này dùng bản tự đánh giá HPDI-Mini mới nhất của HTX. Đó là tự đánh giá nhanh, không phải điểm chứng nhận.</p>
      {refused && <RefusalAlert refused={refused} />}
      <div className={styles.actions}>
        <Button type="submit" size="md" disabled={blocked || busy} isLoading={busy}>Ghi bước tự đánh giá</Button>
      </div>
    </form>
  )
}

/** Pain: the problem, the metric, the baseline, the stop criteria and the sponsor (one person). */
export function PainForm({ people, submit }: { people: Person[]; submit: Submit }) {
  const [v, setV] = useState({ painVi: '', metricNameVi: '', metricUnit: '', metricWindowDays: '', metricSourceVi: '', baselineText: '', dataStatus: 'insufficient_evidence' as DataProvenance, stopCriteriaVi: '', sponsorUserId: '' })
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const [refused, setRefused] = useState<Refused | null>(null)
  const noData = v.dataStatus === 'insufficient_evidence'
  const problems = painProblems(v, noData)
  const set = <K extends keyof typeof v>(key: K) => (value: (typeof v)[K]) => setV((prev) => ({ ...prev, [key]: value }))

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (inFlight.current || busy || problems.length > 0) return
    inFlight.current = true
    setBusy(true)
    setRefused(null)
    try {
      const result = await submit({
        stage: 'pain',
        painVi: v.painVi.trim(),
        metricNameVi: v.metricNameVi.trim(),
        metricUnit: v.metricUnit.trim(),
        metricWindowDays: Number(v.metricWindowDays),
        metricSourceVi: v.metricSourceVi.trim(),
        baselineValue: noData ? null : Number(v.baselineText),
        dataStatus: v.dataStatus,
        stopCriteriaVi: v.stopCriteriaVi.trim(),
        sponsorUserId: v.sponsorUserId,
      })
      // A stage or conflict refusal is shown by the panel, which reads the journey again.
      if (!result.ok && !REREAD_CODES.has(result.code)) setRefused(result)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  return (
    <form className={styles.form} onSubmit={onSubmit} aria-label="Ghi điểm nghẽn">
      <TextField label="Điểm nghẽn" value={v.painVi} max={PAIN_LIMITS.painVi} multiline onChange={set('painVi')} />
      <TextField label="Chỉ số đo" value={v.metricNameVi} max={PAIN_LIMITS.metricNameVi} onChange={set('metricNameVi')} />
      <TextField label="Đơn vị" value={v.metricUnit} max={PAIN_LIMITS.metricUnit} onChange={set('metricUnit')} />
      <NumberField label="Thời gian đo" unit="ngày" value={v.metricWindowDays} hint="Từ 1 đến 366 ngày" onChange={set('metricWindowDays')} />
      <TextField label="Nguồn số liệu" value={v.metricSourceVi} max={PAIN_LIMITS.metricSourceVi} onChange={set('metricSourceVi')} />
      <StatusSelect value={v.dataStatus} onChange={set('dataStatus')} />
      <NumberField label="Giá trị ban đầu" unit={v.metricUnit.trim()} value={noData ? '' : v.baselineText} disabled={noData} hint={noData ? 'Chưa đo thì để trống: không điền số 0' : 'Số đo trước khi làm'} onChange={set('baselineText')} />
      <TextField label="Điều kiện dừng" value={v.stopCriteriaVi} max={PAIN_LIMITS.stopCriteriaVi} multiline onChange={set('stopCriteriaVi')} />
      <SponsorSelect people={people} value={v.sponsorUserId} onChange={set('sponsorUserId')} />
      {problems.length > 0 && <p className={styles.hint}>Còn thiếu: {problems.join('; ')}.</p>}
      {refused && <RefusalAlert refused={refused} />}
      <div className={styles.actions}>
        <Button type="submit" size="md" disabled={problems.length > 0 || busy} isLoading={busy}>Ghi điểm nghẽn</Button>
      </div>
    </form>
  )
}

function SponsorSelect({ people, value, onChange }: { people: Person[]; value: string; onChange: (v: string) => void }) {
  const id = useId()
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>Người bảo trợ</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={`${kit.inp} ${styles.input}`}>
        <option value="">Chọn người bảo trợ</option>
        {people.map((p) => <option key={p.id} value={p.id}>{p.name}{p.role === 'manager' ? ' (trưởng HTX)' : ''}</option>)}
      </select>
    </div>
  )
}

function painProblems(v: { painVi: string; metricNameVi: string; metricUnit: string; metricWindowDays: string; metricSourceVi: string; baselineText: string; stopCriteriaVi: string; sponsorUserId: string }, noData: boolean): string[] {
  const out: string[] = []
  const text: [string, string, number][] = [
    ['điểm nghẽn', v.painVi, PAIN_LIMITS.painVi],
    ['chỉ số đo', v.metricNameVi, PAIN_LIMITS.metricNameVi],
    ['đơn vị', v.metricUnit, PAIN_LIMITS.metricUnit],
    ['nguồn số liệu', v.metricSourceVi, PAIN_LIMITS.metricSourceVi],
    ['điều kiện dừng', v.stopCriteriaVi, PAIN_LIMITS.stopCriteriaVi],
  ]
  for (const [label, value, max] of text) {
    const n = value.trim().length
    if (n === 0) out.push(`${label} chưa điền`)
    else if (n > max) out.push(`${label} quá ${max} ký tự`)
  }
  const days = Number(v.metricWindowDays)
  if (v.metricWindowDays.trim() === '' || !Number.isInteger(days) || days < 1 || days > 366) out.push('thời gian đo từ 1 đến 366 ngày')
  if (!noData && (v.baselineText.trim() === '' || !Number.isFinite(Number(v.baselineText)))) out.push('giá trị ban đầu phải là số, hoặc chọn "Chưa đủ dữ liệu"')
  if (!v.sponsorUserId) out.push('chọn người bảo trợ')
  return out
}

/** Review: the after value, the data status, one decision of three, and the note. `integrate` may be refused by the growth gate. */
export function ReviewForm({ unit, submit }: { unit: string; submit: Submit }) {
  const [v, setV] = useState({ afterText: '', dataStatus: 'insufficient_evidence' as DataProvenance, decision: '' as '' | 'hold' | 'integrate' | 'stop', note: '' })
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const [refused, setRefused] = useState<Refused | null>(null)
  const noData = v.dataStatus === 'insufficient_evidence'
  const problems = reviewProblems(v, noData)
  const decisionName = useId()
  const set = <K extends keyof typeof v>(key: K) => (value: (typeof v)[K]) => setV((prev) => ({ ...prev, [key]: value }))

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (inFlight.current || busy || problems.length > 0 || v.decision === '') return
    inFlight.current = true
    setBusy(true)
    setRefused(null)
    try {
      const result = await submit({
        stage: 'review',
        afterValue: noData ? null : Number(v.afterText),
        dataStatus: v.dataStatus,
        decision: v.decision,
        decisionNoteVi: v.note.trim(),
      })
      // A stage or conflict refusal is shown by the panel, which reads the journey again.
      if (!result.ok && !REREAD_CODES.has(result.code)) setRefused(result)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  return (
    <form className={styles.form} onSubmit={onSubmit} aria-label="Rà soát việc thắng nhanh">
      <StatusSelect value={v.dataStatus} onChange={set('dataStatus')} />
      <NumberField label="Giá trị sau khi làm" unit={unit} value={noData ? '' : v.afterText} disabled={noData} hint={noData ? 'Chưa đo thì để trống: không điền số 0' : 'Số đo sau khi làm'} onChange={set('afterText')} />
      <fieldset className={styles.fieldset}>
        <legend className={styles.label}>Quyết định</legend>
        {(['hold', 'integrate', 'stop'] as const).map((d) => (
          <label key={d} className={styles.radio}>
            <input type="radio" name={decisionName} value={d} checked={v.decision === d} onChange={() => set('decision')(d)} />
            <span>{DECISION_LABEL[d]}</span>
          </label>
        ))}
      </fieldset>
      <TextField label="Ghi chú quyết định" value={v.note} max={REVIEW_NOTE_MAX} multiline onChange={set('note')} />
      {problems.length > 0 && <p className={styles.hint}>Còn thiếu: {problems.join('; ')}.</p>}
      {refused && <RefusalAlert refused={refused} />}
      <div className={styles.actions}>
        <Button type="submit" size="md" disabled={problems.length > 0 || busy} isLoading={busy}>Ghi rà soát</Button>
      </div>
    </form>
  )
}

function reviewProblems(v: { afterText: string; note: string; decision: string }, noData: boolean): string[] {
  const out: string[] = []
  if (!noData && (v.afterText.trim() === '' || !Number.isFinite(Number(v.afterText)))) out.push('giá trị sau khi làm phải là số, hoặc chọn "Chưa đủ dữ liệu"')
  if (v.decision === '') out.push('chọn quyết định')
  const n = v.note.trim().length
  if (n === 0) out.push('ghi chú quyết định chưa điền')
  else if (n > REVIEW_NOTE_MAX) out.push(`ghi chú quyết định quá ${REVIEW_NOTE_MAX} ký tự`)
  return out
}
