// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { auth } from '@/auth'
import { NotFoundError, ValidationError } from '@/domain/errors'
import { RUN_STATUSES, type RunStatus } from '@/domain/workflow-core/run-view'
import { WORKFLOW_CORE_OPS } from '@/domain/workflow-core/ops'
import { workflowRunService } from '@/lib/api/workflow-runs'
import { isWorkflowRunsEnabled } from '@/lib/flags/workflow-runs'
import { requireTenant } from '@/lib/api/tenant'
import { Button } from '@/components/ui'
import { RunTrace } from '@/components/features/workflow-runs/RunTrace'
import { TriageControls } from '@/components/features/workflow-runs/TriageControls'
import { WorkflowInventory } from '@/components/features/workflow-runs/WorkflowInventory'
import { formatVietnamTime, INVALID_LIST_SENTENCE, OP_LABEL, opLabel, STATUS_GLYPH, STATUS_LABEL } from '@/components/features/workflow-runs/labels'
import styles from '@/components/features/workflow-runs/WorkflowRuns.module.css'

export const metadata = { title: 'Lượt chạy workflow' }
export const dynamic = 'force-dynamic'

const PAGE_PATH = '/manager/ai/workflow-runs'
const GLYPH_CLASS: Partial<Record<RunStatus, string>> = { failed: styles.glyphBad, dead_letter: styles.glyphBad, limited: styles.glyphWait, skipped: styles.glyphWait, done: styles.glyphOk }
/** A stored error code is shown only in the shape of a code; any other text in that column is not shown at all. */
const CODE_SHAPE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/

type Query = Record<string, string | string[] | undefined>

/** A repeated parameter (`?status=a&status=b`) counts as its first value. */
function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

/** A read the page can show as one sentence: a bad filter, cursor or correlation id is a 404 or 400 from the service, not an error page. */
async function tolerate<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read
  } catch (error) {
    if (error instanceof ValidationError || error instanceof NotFoundError) return null
    throw error
  }
}

/** Filters, paging and the trace live in the address; only the chosen values are kept, and the cooperative is never in it. */
function pageHref(params: Record<string, string | undefined>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) if (value) query.set(key, value)
  const text = query.toString()
  return text ? `${PAGE_PATH}?${text}` : PAGE_PATH
}

/** The runs of the caller's cooperative, its trace and its installed workflows. The switch is checked before the session is read. */
export default async function ManagerWorkflowRunsPage({ searchParams }: { searchParams: Query }) {
  if (!isWorkflowRunsEnabled()) notFound()
  const session = await auth()
  if (!session) redirect('/login')
  if (session.user?.role !== 'manager') redirect('/unauthorized')

  const tenant = await requireTenant()
  const service = workflowRunService()
  const status = first(searchParams.status)
  const op = first(searchParams.op)
  const cursor = first(searchParams.cursor)
  const traceId = first(searchParams.trace) ?? ''
  const [metrics, page, inventory, trace] = await Promise.all([
    service.metrics(tenant.htxCode),
    tolerate(service.list(tenant.htxCode, { status, op, cursor })),
    service.workflows(tenant.htxCode),
    traceId ? tolerate(service.trace(tenant.htxCode, traceId)) : Promise.resolve(undefined),
  ])
  const filters = { status, op }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>Lượt chạy workflow</h1>
          <p className={styles.subtitle}>Việc tự động chăm sóc khách của HTX. Xem lượt chạy, dấu vết của một lượt và xử lý lượt đã bỏ cuộc.</p>
        </div>
        <Link href="/manager/ai" className={styles.back}>Về hộp duyệt</Link>
      </header>

      <section className={styles.section} aria-labelledby="run-counts">
        <h2 id="run-counts" className={styles.sectionTitle}>24 giờ qua</h2>
        {metrics.dataStatus === 'insufficient_evidence' ? (
          <p className={styles.empty}>Chưa đủ dữ liệu</p>
        ) : (
          <dl className={styles.counts}>
            {RUN_STATUSES.map((status) => (
              <div key={status} className={styles.count}>
                <dt className={styles.countLabel}>{STATUS_LABEL[status]}</dt>
                <dd className={styles.countValue}>{metrics.counts[status]}</dd>
              </div>
            ))}
          </dl>
        )}
      </section>

      <section className={styles.section} aria-labelledby="run-list">
        <h2 id="run-list" className={styles.sectionTitle}>Danh sách lượt chạy</h2>
        <form method="get" action={PAGE_PATH} className={styles.filters}>
          <div className={styles.field}>
            <label htmlFor="filter-status" className={styles.label}>Trạng thái</label>
            <select id="filter-status" name="status" className={styles.select} defaultValue={status ?? ''}>
              <option value="">Tất cả</option>
              {RUN_STATUSES.map((status) => (
                <option key={status} value={status}>{STATUS_LABEL[status]}</option>
              ))}
            </select>
          </div>
          <div className={styles.field}>
            <label htmlFor="filter-op" className={styles.label}>Việc</label>
            <select id="filter-op" name="op" className={styles.select} defaultValue={op ?? ''}>
              <option value="">Tất cả</option>
              {WORKFLOW_CORE_OPS.map((op) => (
                <option key={op} value={op}>{OP_LABEL[op]}</option>
              ))}
            </select>
          </div>
          <Button type="submit" variant="secondary">Lọc</Button>
        </form>

        {page === null ? (
          <p role="status" className={styles.notice}>{INVALID_LIST_SENTENCE}</p>
        ) : page.items.length === 0 ? (
          <p className={styles.empty}>Chưa có lượt chạy nào.</p>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table} aria-label="Lượt chạy workflow">
              <thead>
                <tr>
                  <th scope="col">Trạng thái</th>
                  <th scope="col">Việc</th>
                  <th scope="col">Lần thử</th>
                  <th scope="col">Lý do hoặc mã lỗi</th>
                  <th scope="col">Thời gian</th>
                  <th scope="col">Dấu vết</th>
                  <th scope="col">Xử lý</th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((run) => (
                  <tr key={`${run.op}|${run.day}|${run.correlationId}`}>
                    <td>
                      <span className={styles.status}>
                        <span aria-hidden="true" className={`${styles.glyph} ${GLYPH_CLASS[run.status] ?? ''}`}>{STATUS_GLYPH[run.status]}</span>
                        {STATUS_LABEL[run.status]}
                      </span>
                    </td>
                    <td>{opLabel(run.op)}</td>
                    <td>{run.attempts}</td>
                    <td>
                      {run.reason && <div>Lý do: <span className={styles.mono}>{run.reason}</span></div>}
                      {run.errorCode && CODE_SHAPE.test(run.errorCode) && <div>Mã lỗi: <span className={styles.mono}>{run.errorCode}</span></div>}
                      {!run.reason && !(run.errorCode && CODE_SHAPE.test(run.errorCode)) && '—'}
                    </td>
                    <td>
                      <div>{formatVietnamTime(run.createdAt)}</div>
                      {run.nextAttemptAt && metrics.retryEnabled && <div className={styles.hint}>Thử lại lúc {formatVietnamTime(run.nextAttemptAt)}</div>}
                    </td>
                    <td>
                      <Link href={`${pageHref({ status, op, cursor, trace: run.correlationId })}#run-trace`} className={styles.link}>Xem dấu vết</Link>
                    </td>
                    <td>
                      <TriageControls runId={run.id} status={run.status} retryEnabled={metrics.retryEnabled} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {page?.nextCursor && (
          <Link href={pageHref({ ...filters, cursor: page.nextCursor })} className={styles.pager}>Trang sau</Link>
        )}
      </section>

      {trace !== undefined && <RunTrace correlationId={traceId} trace={trace} />}

      <WorkflowInventory items={inventory.items} />
    </div>
  )
}
