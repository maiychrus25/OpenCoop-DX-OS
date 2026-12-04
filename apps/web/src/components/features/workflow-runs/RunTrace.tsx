// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { TraceResult } from '@/infrastructure/db/workflow-core/PostgresWorkflowRunStore'
import { formatVietnamTime, opLabel, STATUS_LABEL, TRACE_NOT_FOUND_SENTENCE } from './labels'
import styles from './WorkflowRuns.module.css'

type Props = { correlationId: string; trace: (TraceResult & { correlationId: string }) | null }

/** One event or schedule followed through its trigger, its deliveries and its runs. Only codes and times: never an error text. */
export function RunTrace({ correlationId, trace }: Props) {
  return (
    <section id="run-trace" className={styles.section} aria-labelledby="run-trace-title">
      <h2 id="run-trace-title" className={styles.sectionTitle}>Dấu vết lượt chạy</h2>
      {trace === null ? (
        <p role="status" className={styles.notice}>{TRACE_NOT_FOUND_SENTENCE}</p>
      ) : (
        <>
          <p className={styles.hint}>Mã: <span className={styles.mono}>{correlationId}</span></p>
          {trace.trigger ? (
            <p className={styles.hint}>
              Sự kiện gốc: <span className={styles.mono}>{trace.trigger.topic}</span>, lúc {formatVietnamTime(trace.trigger.occurredAt)}
            </p>
          ) : (
            <p className={styles.hint}>Không có sự kiện gốc: đây là lượt theo lịch.</p>
          )}
          <h3 className={styles.sectionTitle}>Giao sự kiện</h3>
          {trace.deliveries.length === 0 ? (
            <p className={styles.empty}>Chưa có lần giao nào.</p>
          ) : (
            <ul className={styles.trace}>
              {trace.deliveries.map((delivery) => (
                <li key={delivery.consumer} className={styles.traceItem}>
                  <span className={styles.mono}>{delivery.consumer}</span>
                  {delivery.failed ? (
                    <span>
                      Giao lỗi sau {delivery.failed.attempts} lần thử, lớp lỗi <span className={styles.mono}>{delivery.failed.errorClass}</span>, HTTP{' '}
                      <span className={styles.mono}>{delivery.failed.statusCode ?? '—'}</span>, lúc {formatVietnamTime(delivery.failed.failedAt)}
                    </span>
                  ) : (
                    <span>Đã giao</span>
                  )}
                </li>
              ))}
            </ul>
          )}
          <h3 className={styles.sectionTitle}>Lượt chạy</h3>
          {trace.runs.length === 0 ? (
            <p className={styles.empty}>Chưa có lượt chạy nào.</p>
          ) : (
            <ul className={styles.trace}>
              {trace.runs.map((run) => (
                <li key={`${run.op}|${run.day}|${run.correlationId}`} className={styles.traceItem}>
                  <span>{opLabel(run.op)}</span>
                  <span>{STATUS_LABEL[run.status]} · lúc {formatVietnamTime(run.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
