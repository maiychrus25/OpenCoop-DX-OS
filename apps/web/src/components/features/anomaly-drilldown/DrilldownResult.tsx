// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useState } from 'react'
import Link from 'next/link'
import { MAX_EVIDENCE_IDS, MIN_SAMPLE, type DrilldownEvidence, type Hypothesis } from '@/domain/anomaly/drilldown'
import {
  comparisonSentence, countSentence, dayText, DATA_STATUS_LABEL, DIMENSION_CAPTION, evidenceNoun, noun, OWNER_ROLE_LABEL, percentText, SIGNAL_LABEL,
} from './drilldown-format'
import styles from './anomaly-drilldown.module.css'

export type ViewerRole = 'manager' | 'accountant' | 'officer'

type Driver = Hypothesis['correlated_drivers'][number]

/** A row's own rate: a figure, "Chưa đủ dữ liệu" under its own minimum sample, or "Không tính" when the dimension has no sample of its own. */
function rateText(rate: number | null, of: number | null): string {
  if (rate !== null) return percentText(rate)
  return of === null ? 'Không tính' : 'Chưa đủ dữ liệu'
}

function DriverTable({ dimension, rows, unit }: { dimension: string; rows: Driver[]; unit: string }) {
  const caption = DIMENSION_CAPTION[dimension] ?? dimension
  return (
    <div className={styles.tableScroll} role="region" aria-label={caption} tabIndex={0}>
      <table className={styles.table}>
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col" rowSpan={2}>Giá trị</th>
            <th scope="colgroup" colSpan={3}>Khoảng này</th>
            <th scope="colgroup" colSpan={3}>Khoảng trước</th>
            <th scope="col" rowSpan={2}>Phần trong mức thay đổi</th>
          </tr>
          <tr>
            <th scope="col">Số</th><th scope="col">Trên</th><th scope="col">Tỷ lệ</th>
            <th scope="col">Số</th><th scope="col">Trên</th><th scope="col">Tỷ lệ</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            // A value is keyed apart from the rest row, so a real value named "other" cannot collide with it.
            <tr key={row.value === null ? 'rest' : `value:${row.value}`}>
              <th scope="row">{row.value ?? 'Các giá trị còn lại'}</th>
              <td className={styles.num}>{row.count} {unit}</td>
              <td className={styles.num}>{row.of === null ? 'Không có mẫu riêng' : `${row.of} ${unit}`}</td>
              <td className={styles.num}>{rateText(row.rate, row.of)}</td>
              <td className={styles.num}>{row.baseline_count} {unit}</td>
              <td className={styles.num}>{row.baseline_of === null ? 'Không có mẫu riêng' : `${row.baseline_of} ${unit}`}</td>
              <td className={styles.num}>{rateText(row.baseline_rate, row.baseline_of)}</td>
              <td className={styles.num}>{row.share_of_delta === null ? 'Không tính' : percentText(row.share_of_delta)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** The evidence ids are the newest records of the numerator in the current window, at most MAX_EVIDENCE_IDS (PrismaAnomalySource). */
function EvidenceDisclosure({ evidence, index, numerator, signal, role }: {
  evidence: DrilldownEvidence; index: number; numerator: number; signal: Hypothesis['kpi_id']; role: ViewerRole
}) {
  const [open, setOpen] = useState(false)
  const listId = `anomaly-evidence-${index}`
  if (evidence.ids.length === 0) return <p className={styles.note}>Không có mã bản ghi nào trong khoảng này.</p>
  const summary = evidence.ids.length < numerator
    ? `${evidence.ids.length} mã mới nhất trong ${numerator} ${evidenceNoun(signal)} (tối đa ${MAX_EVIDENCE_IDS} mã).`
    : `${evidence.ids.length} ${evidenceNoun(signal)}.`
  return (
    <div className={styles.evidence}>
      <p className={styles.note}>{summary}</p>
      <button
        type="button" className={styles.secondaryButton} aria-expanded={open} aria-controls={open ? listId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        Xem mã bản ghi
      </button>
      {open && (
        <ul id={listId} className={styles.idList}>
          {evidence.ids.map((id) => (
            <li key={id}>
              {/* A batch id opens its own record page of the viewer's role; a ticket id is plain text, because the only page that opens a ticket by its id is the accountant's print receipt, a print view rather than a record page. */}
              {signal === 'batch.out_of_band_rate' ? <Link href={`/${role}/processing/${id}`} className={styles.link}>{id}</Link> : id}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** One answer of the drill-down: the observed figure, its comparison, the breakdown, what to read with care, the evidence and the verification description. */
export function DrilldownResult({ data, role }: { data: Hypothesis; role: ViewerRole }) {
  const signal = data.kpi_id
  const unit = noun(signal)
  const { observed } = data
  const insufficient = data.state === 'insufficient_evidence'
  const unavailable = observed.baseline_unavailable_reason
  const groups = new Map<string, Driver[]>()
  for (const row of data.correlated_drivers) groups.set(row.dimension, [...(groups.get(row.dimension) ?? []), row])
  const baselineText = observed.baseline_value !== null
    ? `${percentText(observed.baseline_value)} trên ${observed.baseline_n} ${unit}.`
    : unavailable === 'baseline_below_minimum_sample'
      ? `chỉ có ${observed.baseline_n} ${unit}, dưới mức tối thiểu ${MIN_SAMPLE[signal]} ${unit}, nên chưa so sánh được.`
      : unavailable === 'current_below_minimum_sample' ? 'chưa so sánh được vì khoảng này chưa đủ mẫu.' : 'chưa đủ dữ liệu để so sánh.'

  return (
    <section className={styles.result} aria-labelledby="anomaly-result-title">
      <h2 id="anomaly-result-title" className={styles.resultTitle}>{SIGNAL_LABEL[signal]}</h2>
      <p className={styles.note}>
        Khoảng {dayText(observed.window.from)} đến {dayText(observed.window.to)} (giờ Việt Nam). Nguồn số: {DATA_STATUS_LABEL[data.data_status]}.
      </p>

      <section className={styles.block} aria-labelledby="anomaly-observed-title">
        <h3 id="anomaly-observed-title" className={styles.blockTitle}>Số của khoảng này</h3>
        <p className={styles.figure}>{observed.current_value !== null ? percentText(observed.current_value) : 'Chưa đủ dữ liệu'}</p>
        <p className={styles.text}>{countSentence(signal, observed.numerator, observed.denominator)}.</p>
        {insufficient && <p className={styles.text}>Cần ít nhất {MIN_SAMPLE[signal]} {unit} trong khoảng để tính tỷ lệ.</p>}
      </section>

      {!insufficient && (
        <section className={styles.block} aria-labelledby="anomaly-compare-title">
          <h3 id="anomaly-compare-title" className={styles.blockTitle}>So với khoảng trước</h3>
          <p className={styles.text}>
            Khoảng trước ({dayText(observed.baseline_window.from)} đến {dayText(observed.baseline_window.to)}): {baselineText}
          </p>
          {observed.current_value !== null && observed.baseline_value !== null && (
            <p className={styles.text}>{comparisonSentence(observed.current_value, observed.baseline_value)}</p>
          )}
        </section>
      )}

      <section className={styles.block} aria-labelledby="anomaly-drivers-title">
        <h3 id="anomaly-drivers-title" className={styles.blockTitle}>Phân rã theo chiều</h3>
        {!insufficient && (
          <p className={styles.note}>
            Phần trong mức thay đổi: một giá trị có phần lớn có thể vì chiếm nhiều dòng hơn, dù tỷ lệ riêng của nó không đổi. Phần có thể âm hoặc trên 100%.
            Đây chỉ là cách chia số đã ghi, không phải lý do.
          </p>
        )}
        {Array.from(groups).map(([dimension, rows]) => (
          <DriverTable key={dimension} dimension={dimension} rows={rows} unit={unit} />
        ))}
      </section>

      <section className={styles.block} aria-labelledby="anomaly-confounders-title">
        <h3 id="anomaly-confounders-title" className={styles.blockTitle}>Điều cần lưu ý khi đọc số</h3>
        <ul className={styles.list}>
          {data.confounders.map((text) => <li key={text}>{text}</li>)}
        </ul>
      </section>

      {data.evidence_refs.length > 0 && (
        <section className={styles.block} aria-labelledby="anomaly-evidence-title">
          <h3 id="anomaly-evidence-title" className={styles.blockTitle}>Bản ghi làm nên số</h3>
          {data.evidence_refs.map((evidence, index) => (
            <EvidenceDisclosure key={evidence.table} evidence={evidence} index={index} numerator={observed.numerator} signal={signal} role={role} />
          ))}
        </section>
      )}

      {data.verification_action && (
        <section className={styles.block} aria-labelledby="anomaly-verify-title">
          <h3 id="anomaly-verify-title" className={styles.blockTitle}>Gợi ý việc kiểm chứng</h3>
          <p className={styles.text}>{data.verification_action.title_vi}</p>
          <p className={styles.note}>
            Vai phụ trách gợi ý: {OWNER_ROLE_LABEL[data.verification_action.owner_role]}. Đây chỉ là mô tả: màn hình này không tạo việc và không giao cho ai.
          </p>
        </section>
      )}
    </section>
  )
}
