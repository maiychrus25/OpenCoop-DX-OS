// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { TriangleAlert } from 'lucide-react'
import type { HpdiMiniDraftView, HpdiMiniStateView } from '@/application/hpdi/hpdi-mini-views'
import type { HpdiMiniRole } from '@/domain/hpdi/hpdi-mini-assessment'
import { computeHpdiMini, type HpdiMiniScoreOption } from '@/domain/hpdi/hpdi-mini'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import styles from './assessment.module.css'

type Axis = 'P' | 'D' | 'I'
type Scores = Partial<Record<Axis, HpdiMiniScoreOption>>
type Dialog = 'answer' | 'review' | null

const AXES: Axis[] = ['P', 'D', 'I']
// The four options per axis, lowest to highest; the value is what is sent, the label is the wording of the design (06 section 4).
// This one list feeds the respondent radios, the review table and the review radios.
const AXIS_OPTIONS: Record<Axis, { value: HpdiMiniScoreOption; label: string }[]> = {
  P: [
    { value: 0, label: 'Giấy/truyền miệng' },
    { value: 10, label: 'Công cụ điện tử cơ bản' },
    { value: 20, label: 'Phần mềm rời, cảnh báo có thể bỏ qua' },
    { value: 30, label: 'Liên thông đầu-cuối, chặn cứng' },
  ],
  D: [
    { value: 0, label: 'Vài ngày' },
    { value: 10, label: 'Vài giờ' },
    { value: 20, label: 'Vài phút, dữ liệu hôm qua' },
    { value: 30, label: 'Vài giây/thời gian thực' },
  ],
  I: [
    { value: 0, label: 'Không tự động' },
    { value: 10, label: 'Tự động theo quy tắc' },
    { value: 20, label: 'AI hỗ trợ' },
    { value: 30, label: 'Agentic tự hành' },
  ],
}
const ROLE_TITLE_VI: Record<HpdiMiniRole, string> = { manager: 'Quản lý', officer: 'Cán bộ', accountant: 'Kế toán' }
const DISAGREEMENT_LIMIT = 20
const GENERIC_ERROR_VI = 'Chưa lưu được, thử lại sau.'
// One plain sentence per conflict answer; any other failure shows GENERIC_ERROR_VI, never a code or a status.
const CONFLICT_MESSAGE_VI: Record<string, string> = {
  STALE_ROW_VERSION: 'Có câu trả lời mới, xem lại trước khi chốt',
  ASSESSMENT_COLLECTING: 'Đã có một lần tự đánh giá đang thu ý kiến.',
  ASSESSMENT_SUPERSEDED: 'Kết quả mới nhất vừa thay đổi. Tải lại trang rồi thử lại.',
  ASSESSMENT_CLOSED: 'Lần tự đánh giá này đã được chốt, không sửa được nữa.',
  ASSESSMENT_NO_RESPONSE: 'Chưa có câu trả lời nào để chốt.',
}

/** The option wording with its value, e.g. "Vài giờ (10)". */
const wording = (axis: Axis, value: HpdiMiniScoreOption) => `${AXIS_OPTIONS[axis].find(option => option.value === value)?.label ?? ''} (${value})`

type Outcome = { ok: true } | { ok: false; code: string | null; status: number }

async function send(method: 'POST' | 'PUT', path: string, body: unknown): Promise<Outcome> {
  try {
    const res = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    if (res.ok) return { ok: true }
    const json = (await res.json().catch(() => null)) as { error?: { code?: string } } | null
    return { ok: false, code: json?.error?.code ?? null, status: res.status }
  } catch {
    return { ok: false, code: null, status: 0 }
  }
}

/** The HPDI-Mini actions of the card: start, answer, review and publish, and the CSV link. Every write refreshes the server-rendered card. */
export function HpdiMiniActions({ state }: { state: HpdiMiniStateView }) {
  const router = useRouter()
  const [dialog, setDialog] = useState<Dialog>(null)
  const [answers, setAnswers] = useState<Scores>({})
  const [picks, setPicks] = useState<Scores>({})
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [message, setMessage] = useState('')
  const { draft, latest } = state

  function open(next: Exclude<Dialog, null>) {
    setMessage('')
    // A respondent who already answered sees their own answers and can save changed ones.
    setAnswers(next === 'answer' && draft?.myAnswers ? { ...draft.myAnswers } : {})
    setPicks({})
    setDialog(next)
  }
  function close() {
    setDialog(null)
  }

  /** One request at a time: a second click while one is open is ignored. */
  async function run(method: 'POST' | 'PUT', path: string, body: unknown, onDone: () => void) {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setMessage('')
    const outcome = await send(method, path, body)
    busyRef.current = false
    setBusy(false)
    if (outcome.ok) {
      onDone()
      router.refresh()
      return
    }
    setMessage(CONFLICT_MESSAGE_VI[outcome.code ?? ''] ?? GENERIC_ERROR_VI)
    // The picks were made on an older table: the manager picks again from the refreshed one.
    if (outcome.code === 'STALE_ROW_VERSION') setPicks({})
    // The assessment is closed: the dialog cannot be used any more, so the sentence moves to the card.
    if (outcome.code === 'ASSESSMENT_CLOSED') close()
    if (outcome.status === 409) router.refresh()
  }

  const start = () => run('POST', '/api/assessments/hpdi-mini', {}, () => undefined)

  const answerComplete = AXES.every(axis => answers[axis] !== undefined)
  const submitAnswer = () => {
    if (!draft || !answerComplete) return
    const { P, D, I } = answers
    void run('PUT', `/api/assessments/hpdi-mini/${draft.assessmentId}/response`, { P, D, I }, close)
  }

  const pickComplete = AXES.every(axis => picks[axis] !== undefined)
  const publish = () => {
    if (!draft || !pickComplete) return
    const { P, D, I } = picks
    void run('POST', `/api/assessments/hpdi-mini/${draft.assessmentId}/submit`, { P, D, I, rowVersion: draft.rowVersion }, close)
  }

  const liveRegion = <p aria-live="polite" className={styles.liveMessage}>{message}</p>
  const title = dialog === 'review' ? 'Chốt kết quả tự đánh giá' : 'Tự đánh giá HPDI-Mini'
  // A fresh result is never restarted: there is no way to cancel a started assessment.
  const canStartNow = state.canStart && !draft && (!latest || latest.freshness === 'stale')

  return (
    <>
      <div className={styles.actions}>
        {canStartNow && <Button variant="primary" isLoading={busy} onClick={start}>Bắt đầu tự đánh giá</Button>}
        {draft && <Button variant="secondary" onClick={() => open('answer')}>Trả lời tự đánh giá</Button>}
        {draft && state.canSubmit && <Button variant="secondary" onClick={() => open('review')}>Xem và chốt kết quả</Button>}
        {latest && state.canExport && <a className={styles.csvLink} href={`/api/assessments/hpdi-mini/snapshots/${latest.snapshotId}/export.csv`}>Tải CSV</a>}
      </div>
      {dialog === null && liveRegion}

      {/* Kept mounted so the modal hands focus back to the trigger when it closes. */}
      <Modal isOpen={dialog !== null} onClose={close} title={title} size="md">
        {dialog === 'answer' && draft && (
          <AnswerForm answers={answers} onChange={(axis, value) => setAnswers(prev => ({ ...prev, [axis]: value }))} onSubmit={submitAnswer} busy={busy} complete={answerComplete} />
        )}
        {dialog === 'review' && draft && (
          <ReviewForm draft={draft} picks={picks} onChange={(axis, value) => setPicks(prev => ({ ...prev, [axis]: value }))} onSubmit={publish} busy={busy} complete={pickComplete} />
        )}
        {dialog !== null && liveRegion}
      </Modal>
    </>
  )
}

function AnswerForm(props: { answers: Scores; onChange: (axis: Axis, value: HpdiMiniScoreOption) => void; onSubmit: () => void; busy: boolean; complete: boolean }) {
  const { answers, onChange, onSubmit, busy, complete } = props
  const answered = AXES.filter(axis => answers[axis] !== undefined).length
  const preview = complete ? computeHpdiMini({ P: answers.P!, D: answers.D!, I: answers.I!, recordedAt: null, asOf: new Date() }) : null
  return (
    <form className={styles.dialogBody} onSubmit={event => { event.preventDefault(); onSubmit() }}>
      {AXES.map(axis => (
        <fieldset key={axis} className={styles.group}>
          <legend className={styles.groupLegend}>{`Câu ${axis}`}</legend>
          {AXIS_OPTIONS[axis].map(option => (
            <label key={option.value} className={styles.option}>
              <input type="radio" name={`answer-${axis}`} value={option.value} checked={answers[axis] === option.value} onChange={() => onChange(axis, option.value)} />
              <span>{option.label}</span>
            </label>
          ))}
        </fieldset>
      ))}
      <p className={styles.counter}>{`${answered}/3 câu`}</p>
      {preview && (
        <div className={styles.preview}>
          <p className={styles.previewLabel}>Xem trước, chưa lưu</p>
          <p>{`H ${Number(preview.tenths.H) / 10} · Mức ${preview.level}`}</p>
        </div>
      )}
      <Button type="submit" variant="primary" disabled={!complete} isLoading={busy}>Gửi câu trả lời</Button>
    </form>
  )
}

function ReviewForm(props: { draft: HpdiMiniDraftView; picks: Scores; onChange: (axis: Axis, value: HpdiMiniScoreOption) => void; onSubmit: () => void; busy: boolean; complete: boolean }) {
  const { draft, picks, onChange, onSubmit, busy, complete } = props
  const responses = draft.responses ?? []
  const answeredRoles = draft.answeredRoles.length
  return (
    <form className={styles.dialogBody} onSubmit={event => { event.preventDefault(); onSubmit() }}>
      {answeredRoles === 0 && <p className={styles.counter}>Chưa có vai nào trả lời.</p>}
      {answeredRoles === 1 && <p className={styles.counter}>Mẫu ít: chỉ 1 vai trả lời</p>}
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <caption className={styles.caption}>Câu trả lời theo vai</caption>
          <thead>
            <tr><th scope="col">Vai</th>{AXES.map(axis => <th key={axis} scope="col">{`Câu ${axis}`}</th>)}</tr>
          </thead>
          <tbody>
            {responses.map((response, index) => (
              // The index keeps the key unique when two respondents share one role.
              <tr key={`${response.role}-${index}`}>
                <th scope="row">{ROLE_TITLE_VI[response.role]}</th>
                {AXES.map(axis => <td key={axis}>{wording(axis, response.answers[axis])}</td>)}
              </tr>
            ))}
          </tbody>
          {draft.disagreement && (
            <tfoot>
              <tr>
                <th scope="row">Lệch</th>
                {AXES.map(axis => {
                  const spread = draft.disagreement![axis]
                  return (
                    <td key={axis}>
                      {spread >= DISAGREEMENT_LIMIT ? (
                        <span className={styles.flag}><TriangleAlert size={16} aria-hidden="true" />{` Lệch lớn: ${spread} điểm`}</span>
                      ) : (
                        `${spread} điểm`
                      )}
                    </td>
                  )
                })}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {AXES.map(axis => {
        // One radio per distinct value answered on this axis, ascending; the roles that chose it are named on it.
        const values = Array.from(new Set(responses.map(response => response.answers[axis]))).sort((a, b) => a - b)
        return (
          <fieldset key={axis} className={styles.group}>
            <legend className={styles.groupLegend}>{`Câu ${axis}`}</legend>
            {values.map(value => {
              const roles = Array.from(new Set(responses.filter(response => response.answers[axis] === value).map(response => response.role)))
              return (
                <label key={value} className={styles.option}>
                  <input type="radio" name={`pick-${axis}`} value={value} checked={picks[axis] === value} onChange={() => onChange(axis, value)} />
                  <span>{`${wording(axis, value)}: ${roles.map(role => ROLE_TITLE_VI[role]).join(', ')}`}</span>
                </label>
              )
            })}
          </fieldset>
        )
      })}
      <Button type="submit" variant="primary" disabled={!complete} isLoading={busy}>Chốt kết quả</Button>
    </form>
  )
}
