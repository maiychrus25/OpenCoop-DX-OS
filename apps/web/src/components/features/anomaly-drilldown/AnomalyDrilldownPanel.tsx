// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useRef, useState } from 'react'
import type { AnomalySignal, DayWindow, Hypothesis } from '@/domain/anomaly/drilldown'
import { vnDayOf } from '@/domain/shared/local-day'
import { redirectToLogin } from '@/lib/api/redirect-to-login'
import { DrilldownResult } from './DrilldownResult'
import { defaultWindow, SIGNAL_LABEL, windowProblem } from './drilldown-format'
import styles from './anomaly-drilldown.module.css'

const LOAD_FAILED = 'Không thể tải phân tích. Vui lòng thử lại sau.'
const BAD_REQUEST = 'Khoảng ngày hoặc tín hiệu chưa đúng. Vui lòng chọn lại.'
const FORBIDDEN = 'Vai của bạn không xem được tín hiệu này.'
const NOT_OPEN = 'Tính năng này chưa mở.'
const BEFORE_FIRST = 'Chọn tín hiệu và khoảng ngày, rồi bấm Xem để xem số của khoảng đó.'

interface Query extends DayWindow { signal: AnomalySignal }
type NotApplicable = { state: 'not_applicable'; kpi_id: AnomalySignal }
type Result =
  | { kind: 'data'; data: Hypothesis }
  | { kind: 'not_applicable'; signal: AnomalySignal }
  | { kind: 'failed'; message: string; retry: boolean }

async function serverMessage(response: Response): Promise<string | null> {
  const json = await response.json().catch(() => null)
  return typeof json?.error?.message === 'string' ? json.error.message : null
}

/** One GET for the chosen signal and window. Nothing is stored in the browser; the answer is only shown. */
async function requestDrilldown(query: Query): Promise<Result> {
  const params = new URLSearchParams({ signal: query.signal, from: query.from, to: query.to })
  const failed = (message: string, retry: boolean): Result => ({ kind: 'failed', message, retry })
  let response: Response
  try {
    response = await fetch(`/api/anomaly/drilldown?${params.toString()}`)
  } catch {
    return failed(LOAD_FAILED, true)
  }
  // As fetchJson does: a signed-out user leaves for login and this request never settles.
  if (response.status === 401) {
    redirectToLogin()
    return new Promise<Result>(() => undefined)
  }
  if (response.status === 400) return failed((await serverMessage(response)) ?? BAD_REQUEST, false)
  if (response.status === 403) return failed(FORBIDDEN, false)
  if (response.status === 404) return failed(NOT_OPEN, false)
  if (!response.ok) return failed(LOAD_FAILED, true)
  try {
    const body = (await response.json()) as { data: Hypothesis | NotApplicable }
    if ('state' in body.data && body.data.state === 'not_applicable') return { kind: 'not_applicable', signal: query.signal }
    return { kind: 'data', data: body.data as Hypothesis }
  } catch {
    return failed(LOAD_FAILED, true)
  }
}

/** The signal choice, the window and the answer. `signals` comes from the page: the signals this role may read. */
export function AnomalyDrilldownPanel({ signals }: { signals: readonly AnomalySignal[] }) {
  const [signal, setSignal] = useState<AnomalySignal>(signals[0])
  const [range, setRange] = useState<DayWindow>(() => defaultWindow(vnDayOf(new Date())))
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<Result | null>(null)
  const [sent, setSent] = useState<Query | null>(null)
  // A press while a request is open is ignored; a ref, so two presses in one tick cannot both pass.
  const inFlight = useRef(false)
  const latest = useRef(0)

  const problem = windowProblem(range.from, range.to, vnDayOf(new Date()))

  async function send(query: Query) {
    if (inFlight.current || windowProblem(query.from, query.to, vnDayOf(new Date())) !== null) return
    inFlight.current = true
    const mine = ++latest.current
    setSent(query)
    setResult(null)
    setLoading(true)
    try {
      const next = await requestDrilldown(query)
      // Only the newest request may show its answer.
      if (latest.current === mine) setResult(next)
    } finally {
      inFlight.current = false
      if (latest.current === mine) setLoading(false)
    }
  }

  const submit = () => {
    void send({ signal, ...range })
  }

  const status = loading ? 'Đang tải phân tích...' : ''

  return (
    <div className={styles.panel}>
      <form
        className={styles.controls}
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        {signals.length > 1 && (
          <div className={styles.field}>
            <label htmlFor="anomaly-signal">Tín hiệu</label>
            <select id="anomaly-signal" className={styles.input} value={signal} onChange={(event) => setSignal(event.target.value as AnomalySignal)}>
              {signals.map((item) => <option key={item} value={item}>{SIGNAL_LABEL[item]}</option>)}
            </select>
          </div>
        )}
        <div className={styles.field}>
          <label htmlFor="anomaly-from">Từ ngày</label>
          <input
            id="anomaly-from" type="date" className={styles.input} value={range.from} aria-describedby="anomaly-window-problem"
            onChange={(event) => setRange((value) => ({ ...value, from: event.target.value }))}
          />
        </div>
        <div className={styles.field}>
          <label htmlFor="anomaly-to">Đến ngày</label>
          <input
            id="anomaly-to" type="date" className={styles.input} value={range.to} aria-describedby="anomaly-window-problem"
            onChange={(event) => setRange((value) => ({ ...value, to: event.target.value }))}
          />
        </div>
        <button type="submit" className={styles.primaryButton} disabled={loading || problem !== null}>Xem</button>
      </form>
      {problem && <p id="anomaly-window-problem" className={styles.problem}>{problem}</p>}
      <p role="status" className={styles.status}>{status}</p>

      {result?.kind === 'failed' && (
        <div role="alert" className={styles.failure}>
          <p className={styles.failureText}>{result.message}</p>
          {result.retry && sent && (
            <button type="button" className={styles.secondaryButton} onClick={() => void send(sent)}>Thử lại</button>
          )}
        </div>
      )}
      {result?.kind === 'not_applicable' && (
        <p className={styles.note}>Hợp tác xã này chưa có dữ liệu chè cho {SIGNAL_LABEL[result.signal].toLowerCase()}.</p>
      )}
      {result?.kind === 'data' && <DrilldownResult data={result.data} />}
      {!sent && <p className={styles.note}>{BEFORE_FIRST}</p>}
    </div>
  )
}
