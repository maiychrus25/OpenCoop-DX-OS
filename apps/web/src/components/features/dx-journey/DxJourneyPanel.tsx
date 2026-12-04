// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { JourneyChoices, JourneyOverview, JourneyRecordView } from '@/application/dx-journey/DxJourneyService'
import { Button } from '@/components/ui/Button'
import kit from '@/components/features/farmer-web/kit.module.css'
import { fetchJson } from '@/lib/api/fetch-json'
import { AssessmentForm, PainForm, ReviewForm, type Person, type Submit, type SubmitResult } from './DxJourneyForms'
import { QuickWinForm } from './DxJourneyQuickWinForm'
import {
  baselineText,
  blockerSentence,
  DECISION_LABEL,
  dataStatusLabel,
  dateText,
  EVIDENCE_VI,
  LOAD_JOURNEY_FAILED,
  NO_DATA,
  NO_NAME,
  NO_PERSON,
  reasonText,
  REREAD_CODES,
  refusalSentence,
  remedyText,
  STAGE_STEPS,
  type StageName,
} from './journey-format'
import styles from './dx-journey.module.css'

type NextStep = 'assessment' | 'pain' | 'quick_win' | 'review' | 'wait'
const CHOICES_FAILED = 'Chưa lấy được danh sách để ghi bước này. Vui lòng thử lại.'

const STATUS_VI: Record<string, string> = { open: 'chưa làm', in_progress: 'đang làm', done: 'đã xong' }

/** The next action in words; a task closed as anything but "done" says so, never "đã xong". */
function actionText(action: NonNullable<JourneyOverview['current']['nextAction']>): string {
  const title = action.titleVi ?? 'Chưa tra được tên việc'
  if (action.status === 'done' && action.closedReason !== 'done') return `${title}, đóng không phải do làm xong`
  return `${title}, ${STATUS_VI[action.status ?? ''] ?? 'chưa rõ trạng thái'}`
}

/** The stage the journey allows next, from the current stage and the read-only facts; the server still judges every write. */
function nextStepOf(view: JourneyOverview): NextStep {
  if (view.stage === null || view.stage === 'review') return 'assessment'
  if (view.stage === 'assessment') return 'pain'
  if (view.stage === 'pain') return 'quick_win'
  return view.reviewDue ? 'review' : 'wait'
}

const stageIndex = (stage: StageName | null): number => STAGE_STEPS.findIndex((s) => s.stage === stage)
function personText(id: string | null, name: string | null): string {
  if (id === null) return NO_PERSON
  return name ?? NO_NAME
}

/** A value with its unit; when the unit is not known the number says so, and a null value is "Chưa đủ dữ liệu". */
const valueText = (value: number | null, unit: string | null): string => {
  if (value === null) return NO_DATA
  return unit ? `${value} ${unit}` : `${value} (chưa rõ đơn vị)`
}

/** The unit of the pain record of one cycle, when that record is among the ones given. */
function unitOfCycle(records: JourneyRecordView[], cycleNo: number): string | null {
  const pain = records.find((r) => r.stage === 'pain' && r.cycleNo === cycleNo)
  return pain?.stage === 'pain' ? pain.metricUnit : null
}

function RecordBody({ record, unit }: { record: JourneyRecordView; unit: string | null }) {
  switch (record.stage) {
    case 'assessment':
      return (
        <>
          {'assessmentLabelVi' in record && <p className={styles.strong}>{record.assessmentLabelVi}</p>}
          {'warningVi' in record && <p className={styles.note}>{record.warningVi}</p>}
        </>
      )
    case 'pain':
      return (
        <>
          <p>{record.painVi}</p>
          <p className={styles.note}>
            Chỉ số: {record.metricNameVi}. {baselineText(record.baselineValue, record.metricUnit, record.dataStatus)}
          </p>
          <p className={styles.note}>Đo trong {record.metricWindowDays} ngày, nguồn: {record.metricSourceVi}</p>
          <p className={styles.note}>Điều kiện dừng: {record.stopCriteriaVi}</p>
        </>
      )
    case 'quick_win':
      return <p>Đã chọn người phụ trách, mục tiêu và việc tiếp theo.</p>
    case 'review':
      return (
        <>
          <p className={styles.strong}>Quyết định: {DECISION_LABEL[record.decision]}</p>
          <p className={styles.note}>Giá trị sau khi làm: {valueText(record.afterValue, unit)}</p>
          <p className={styles.note}>{record.decisionNoteVi}</p>
        </>
      )
  }
}

function RecordItem({ record, unit, withCycle }: { record: JourneyRecordView; unit: string | null; withCycle?: boolean }) {
  const label = STAGE_STEPS.find((s) => s.stage === record.stage)?.label
  return (
    <li className={styles.record}>
      <p className={styles.recordHead}>
        <span className={styles.strong}>{withCycle ? `Vòng ${record.cycleNo}, ` : ''}Bước {record.seq}: {label}</span>
        <span className={styles.badge}>{dataStatusLabel(record.dataStatus)}</span>
      </p>
      <RecordBody record={record} unit={unit} />
      <p className={styles.note}>Ghi ngày {dateText(record.recordedAt)}</p>
    </li>
  )
}

/** The DX Journey of the cooperative: one focus at a time. Only a manager sees the forms; the other roles read. */
export function DxJourneyPanel({ canRecord }: { canRecord: boolean }) {
  const [view, setView] = useState<JourneyOverview | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [retryKey, setRetryKey] = useState(0)
  const [choices, setChoices] = useState<JourneyChoices | null>(null)
  const [choicesError, setChoicesError] = useState(false)
  const [earlierOpen, setEarlierOpen] = useState(false)
  // A refusal that says the journey moved on: shown here, because the form may unmount when the journey is read again.
  const [stateNote, setStateNote] = useState<string | null>(null)
  const latest = useRef(0)
  const choicesLatest = useRef(0)
  const headingRef = useRef<HTMLHeadingElement>(null)

  const load = useCallback(async () => {
    const mine = ++latest.current
    try {
      const body = await fetchJson<{ data: JourneyOverview }>('/api/dx-journey')
      if (latest.current !== mine) return
      setView(body.data)
      setLoadError(false)
    } catch {
      if (latest.current === mine) setLoadError(true)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load, retryKey])

  /** The people, goals and tasks a manager may choose from: read on load and again after each written record or refused quick win. */
  const loadChoices = useCallback(async () => {
    const mine = ++choicesLatest.current
    try {
      const body = await fetchJson<{ data: JourneyChoices }>('/api/dx-journey/choices')
      if (choicesLatest.current !== mine) return
      setChoices(body.data)
      setChoicesError(false)
    } catch {
      if (choicesLatest.current === mine) setChoicesError(true)
    }
  }, [])

  useEffect(() => {
    if (canRecord) void loadChoices()
  }, [canRecord, loadChoices])

  /** A written record reads the journey again and returns the focus to its heading; a refusal that names the journey's state reads it again too. */
  const submit: Submit = async (body) => {
    setStateNote(null)
    let result: SubmitResult
    try {
      const response = await fetch('/api/dx-journey/records', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      if (response.ok) result = { ok: true }
      else {
        const json = await response.json().catch(() => null)
        result = {
          ok: false,
          code: typeof json?.error?.code === 'string' ? json.error.code : '',
          reasons: Array.isArray(json?.error?.reasons) ? json.error.reasons : [],
          remedy: typeof json?.error?.remedy === 'string' ? json.error.remedy : null,
        }
      }
    } catch {
      result = { ok: false, code: '', reasons: [], remedy: null }
    }
    if (result.ok) {
      await Promise.all([load(), loadChoices()])
      headingRef.current?.focus()
    } else {
      if (REREAD_CODES.has(result.code)) {
        setStateNote(refusalSentence(result.code))
        await load()
      }
      // The choices may be stale after any refused quick win.
      if (body.stage === 'quick_win') await loadChoices()
    }
    return result
  }

  const heading = (
    <div className={kit.ph}>
      <h2 id="dx-journey-title" ref={headingRef} tabIndex={-1} className={styles.heading}>Hành trình của HTX</h2>
    </div>
  )

  if (loadError) {
    return (
      <section className={kit.pn} aria-labelledby="dx-journey-title">
        {heading}
        <div className={styles.stateBox}>
          {stateNote && <p role="alert" className={styles.error}>{stateNote}</p>}
          <p role="alert" className={styles.error}>{LOAD_JOURNEY_FAILED}</p>
          <Button variant="secondary" size="sm" className={styles.touch} onClick={() => setRetryKey((key) => key + 1)}>Thử lại</Button>
        </div>
      </section>
    )
  }

  if (!view) {
    return (
      <section className={kit.pn} aria-labelledby="dx-journey-title">
        {heading}
        <p role="status" className={styles.note}>Đang tải hành trình...</p>
      </section>
    )
  }

  const next = nextStepOf(view)
  const people: Person[] | null = choices ? choices.people.map((p) => ({ id: p.userId, name: p.name, role: p.role })) : null
  const choicesRetry = (
    <div className={styles.stateBox}>
      <p role="alert" className={styles.error}>{CHOICES_FAILED}</p>
      <Button variant="secondary" size="sm" className={styles.touch} onClick={() => void loadChoices()}>Thử lại</Button>
    </div>
  )
  const at = stageIndex(view.stage)
  const blocksAssessment = view.blockers.includes('ASSESSMENT_REQUIRED')

  return (
    <section className={kit.pn} aria-labelledby="dx-journey-title">
      {heading}
      <div className={styles.body}>
        <ol className={styles.steps} aria-label="Các bước hành trình">
          {STAGE_STEPS.map((s, i) => {
            const state = at === -1 || i > at ? 'Chưa ghi' : i === at ? 'Bước vừa ghi' : 'Đã ghi'
            return (
              <li key={s.stage} className={`${styles.step} ${i === at ? styles.stepCurrent : i < at ? styles.stepDone : ''}`} aria-current={i === at ? 'step' : undefined}>
                <span className={styles.stepNo}>{i + 1}</span>
                <span className={styles.stepLabel}>{s.label}</span>
                <span className={styles.stepState}>{state}</span>
              </li>
            )
          })}
        </ol>

        {view.blockers.length > 0 && (
          <ul className={styles.plainList} aria-label="Điều kiện chưa đủ">
            {view.blockers.map((code) => <li key={code} className={styles.warn}>{blockerSentence(code)}</li>)}
          </ul>
        )}

        {view.cycleNo === null ? (
          <p className={styles.note}>
            Chưa có vòng nào. Hành trình có bốn bước: Đánh giá, Điểm nghẽn, Việc thắng nhanh và Rà soát. Mỗi bước chỉ mở khi bước trước đã ghi.
          </p>
        ) : (
          <>
            {view.reviewDue && <p role="status" className={styles.notice}>Việc thắng nhanh đã xong. Có thể ghi bước Rà soát.</p>}
            <section className={styles.block} aria-labelledby="dx-journey-one">
              <h3 id="dx-journey-one" className={styles.blockTitle}>Một người, một mục tiêu, một chỉ số, một việc tiếp theo</h3>
              <dl className={styles.facts}>
                <dt>Người phụ trách</dt>
                <dd>{personText(view.current.owner, view.current.ownerName)}</dd>
                <dt>Người dự phòng</dt>
                <dd>{view.current.backup === null ? 'Không có' : personText(view.current.backup, view.current.backupName)}</dd>
                <dt>Người bảo trợ</dt>
                <dd>{personText(view.current.sponsor, view.current.sponsorName)}</dd>
                <dt>Mục tiêu</dt>
                <dd>{view.current.goal ? (view.current.goal.labelVi ?? 'Chưa tra được tên mục tiêu') : NO_PERSON}</dd>
                <dt>Chỉ số</dt>
                <dd>
                  {view.current.metric
                    ? `${view.current.metric.nameVi}, đo trong ${view.current.metric.windowDays} ngày, nguồn: ${view.current.metric.sourceVi}. ${baselineText(view.current.metric.baselineValue, view.current.metric.unit, view.current.metric.baselineStatus)}`
                    : NO_PERSON}
                </dd>
                <dt>Việc tiếp theo</dt>
                <dd>
                  {view.current.nextAction ? actionText(view.current.nextAction) : NO_PERSON}
                </dd>
              </dl>
            </section>
          </>
        )}

        <section className={styles.block} aria-labelledby="dx-journey-next">
          <h3 id="dx-journey-next" className={styles.blockTitle}>Bước tiếp theo</h3>
          {stateNote && <p role="alert" className={styles.error}>{stateNote}</p>}
          {!canRecord && <p className={styles.note}>Trưởng HTX ghi các bước của hành trình trên màn hình này.</p>}
          {canRecord && next === 'assessment' && (
            <>
              <p className={styles.strong}>Đánh giá</p>
              <AssessmentForm blocked={blocksAssessment} submit={submit} />
            </>
          )}
          {canRecord && next === 'pain' && (
            <>
              <p className={styles.strong}>Điểm nghẽn</p>
              {choicesError && choicesRetry}
              {!choicesError && people === null && <p role="status" className={styles.note}>Đang tải danh sách...</p>}
              {!choicesError && people && <PainForm people={people} submit={submit} />}
            </>
          )}
          {canRecord && next === 'quick_win' && (
            <>
              <p className={styles.strong}>Việc thắng nhanh</p>
              {choicesError && choicesRetry}
              {!choicesError && choices === null && <p role="status" className={styles.note}>Đang tải danh sách...</p>}
              {!choicesError && choices && choices.goals === null && (
                <p className={styles.note}>Chưa có kế hoạch mùa vụ được thông qua cho mùa này, nên chưa chọn được mục tiêu.</p>
              )}
              {!choicesError && choices && choices.goals !== null && <QuickWinForm choices={choices} submit={submit} />}
            </>
          )}
          {canRecord && next === 'review' && (
            <>
              <p className={styles.strong}>Rà soát</p>
              <ReviewForm unit={view.current.metric?.unit ?? ''} submit={submit} />
            </>
          )}
          {next === 'wait' && <p className={styles.note}>Việc thắng nhanh chưa xong nên chưa rà soát được.</p>}
        </section>

        <section className={styles.block} aria-labelledby="dx-journey-gate">
          <h3 id="dx-journey-gate" className={styles.blockTitle}>Cổng mở rộng</h3>
          <p className={styles.strong}>{view.gate.expansionAllowed ? 'Đủ điều kiện để xem xét mở rộng.' : 'Đang đóng: chưa mở rộng.'}</p>
          {view.gate.reasons.length > 0 && (
            <ul className={styles.plainList}>
              {view.gate.reasons.map((reason) => <li key={reason}>{reasonText(reason)}</li>)}
            </ul>
          )}
          {view.gate.remedy && <p className={styles.note}>{remedyText(view.gate.remedy)}</p>}
          <p className={styles.note}>
            Bằng chứng quy trình (P): {EVIDENCE_VI[view.gate.evidence.P]}. Bằng chứng dữ liệu (D): {EVIDENCE_VI[view.gate.evidence.D]}.
          </p>
          <p className={styles.note}>Số ban đầu: {dataStatusLabel(view.gate.baselineStatus)}. Số sau khi làm: {dataStatusLabel(view.gate.afterStatus)}.</p>
        </section>

        {view.cycleNo !== null && (
          <section className={styles.block} aria-labelledby="dx-journey-records">
            <h3 id="dx-journey-records" className={styles.blockTitle}>Các bước của vòng {view.cycleNo}</h3>
            <ol className={styles.plainList}>
              {view.records.map((record) => <RecordItem key={record.id} record={record} unit={view.current.metric?.unit ?? null} />)}
            </ol>
          </section>
        )}

        {view.earlier.records.length > 0 && (
          <section className={styles.block}>
            <Button variant="secondary" size="sm" className={styles.touch} aria-expanded={earlierOpen} aria-controls={earlierOpen ? 'dx-journey-earlier' : undefined} onClick={() => setEarlierOpen((open) => !open)}>
              {earlierOpen ? 'Ẩn các vòng trước' : `Xem các vòng trước (${view.earlier.records.length} bước)`}
            </Button>
            {earlierOpen && (
              <div id="dx-journey-earlier">
                <ol className={styles.plainList}>
                  {view.earlier.records.map((record) => <RecordItem key={record.id} record={record} unit={unitOfCycle(view.earlier.records, record.cycleNo)} withCycle />)}
                </ol>
                {view.earlier.more && <p className={styles.note}>Chỉ hiện {view.earlier.records.length} bước gần nhất của các vòng trước.</p>}
              </div>
            )}
          </section>
        )}
      </div>
    </section>
  )
}
