// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ConflictError, NotFoundError, ValidationError } from '@/domain/errors'
import { WORKFLOW_CORE_OPS } from '@/domain/workflow-core/ops'
import { isRealDay, parseCorrelationId, RUN_STATUSES, type RunStatus, type RunView, type TriageAction, type TriageReasonCode } from '@/domain/workflow-core/run-view'
import type { RunCursorKey, TraceResult, TriageResult } from '@/infrastructure/db/workflow-core/PostgresWorkflowRunStore'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Postgres's text of a timestamptz, with a date and a time that exist (the pattern alone would let 2026-02-30 or 25:61 reach the cast and come back as a database error). */
const CREATED_AT_RE = /^(\d{4}-\d{2}-\d{2}) (\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?([+-])(\d{2})(?::(\d{2}))?$/
function isRealCreatedAt(value: string): boolean {
  const m = CREATED_AT_RE.exec(value)
  return m !== null && isRealDay(m[1]) && Number(m[2]) < 24 && Number(m[3]) < 60 && Number(m[4]) < 60 && Number(m[6]) <= 15 && Number(m[7] ?? 0) < 60
}

export interface WorkflowRunStorePort {
  list(htxCode: string, filter: { status?: RunStatus; op?: string; after?: RunCursorKey }): Promise<{ items: RunView[]; next: RunCursorKey | null }>
  trace(htxCode: string, correlation: NonNullable<ReturnType<typeof parseCorrelationId>>): Promise<TraceResult | null>
  inventory(): Promise<{ appId: string; appName: string; appVersion: string; manifest: Record<string, unknown> }[]>
  metrics(htxCode: string): Promise<{ counts: Record<RunStatus, number>; oldestDueAgeSeconds: number | null }>
  triage(htxCode: string, runId: string, actorId: string, action: TriageAction, reasonCode: TriageReasonCode): Promise<TriageResult>
}

type Deps = { store: WorkflowRunStorePort; isEnabledFor(appId: string, htxCode: string): Promise<boolean>; retryEnabled(): boolean; now?: () => Date }

/** The cursor is the primary-key position of the last run of a page, opaque to the caller. */
export function encodeCursor(key: RunCursorKey): string {
  return Buffer.from(JSON.stringify([key.createdAt, key.op, key.subject, key.day])).toString('base64url')
}

export function decodeCursor(value: string): RunCursorKey {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'))
    if (Array.isArray(parsed) && parsed.length === 4 && parsed.every((p) => typeof p === 'string' && p.length <= 200)) {
      const [createdAt, op, subject, day] = parsed as string[]
      if (isRealCreatedAt(createdAt) && isRealDay(day)) return { createdAt, op, subject, day }
    }
  } catch {
    // falls through to the one error below
  }
  throw new ValidationError("Invalid field 'cursor'")
}

/** A manager's read of the run ledger and the triage of runs the system gave up on. The cooperative is always the caller's, never an input. */
export class WorkflowRunService {
  constructor(private readonly deps: Deps) {}

  async list(htxCode: string, query: { status?: string | null; op?: string | null; cursor?: string | null }): Promise<{ items: RunView[]; nextCursor: string | null }> {
    const status = query.status || undefined
    if (status !== undefined && !(RUN_STATUSES as readonly string[]).includes(status)) throw new ValidationError("Invalid field 'status'")
    // `care.feedback_asked` is not in this list, so a marker can never be asked for.
    const op = query.op || undefined
    if (op !== undefined && !(WORKFLOW_CORE_OPS as readonly string[]).includes(op)) throw new ValidationError("Invalid field 'op'")
    const after = query.cursor ? decodeCursor(query.cursor) : undefined
    const page = await this.deps.store.list(htxCode, { status: status as RunStatus | undefined, op, after })
    return { items: page.items, nextCursor: page.next ? encodeCursor(page.next) : null }
  }

  async trace(htxCode: string, correlationId: string | null): Promise<{ correlationId: string } & TraceResult> {
    const correlation = correlationId ? parseCorrelationId(correlationId) : null
    if (correlation === null) throw new ValidationError("Invalid field 'correlationId'")
    const found = await this.deps.store.trace(htxCode, correlation)
    if (found === null) throw new NotFoundError('Không tìm thấy.')
    return { correlationId: correlationId as string, ...found }
  }

  async workflows(htxCode: string) {
    const apps = await this.deps.store.inventory()
    const items = []
    for (const app of apps) {
      const declared = Array.isArray(app.manifest.workflows) ? (app.manifest.workflows as Record<string, unknown>[]) : []
      items.push({
        appId: app.appId,
        appName: app.appName,
        appVersion: app.appVersion,
        enabled: await this.deps.isEnabledFor(app.appId, htxCode),
        workflows: declared.map((w) => ({
          name: String(w.name ?? ''),
          file: String(w.file ?? ''),
          on: typeof w.on === 'string' ? w.on : null,
          ops: Array.isArray(w.ops) ? w.ops.filter((o): o is string => typeof o === 'string') : [],
        })),
      })
    }
    // Nothing here imports, publishes or activates a workflow: the editor stays a draft (the architecture test pins it).
    return { items, editor: { mode: 'draft_only' as const, publish: false as const } }
  }

  async metrics(htxCode: string) {
    const { counts, oldestDueAgeSeconds } = await this.deps.store.metrics(htxCode)
    const total = Object.values(counts).reduce((a, b) => a + b, 0)
    return {
      asOf: (this.deps.now ?? (() => new Date()))().toISOString(),
      counts,
      oldestDueAgeSeconds,
      retryEnabled: this.deps.retryEnabled(),
      // No run in the window is "no evidence", never zeros presented as real.
      dataStatus: total === 0 ? ('insufficient_evidence' as const) : ('real' as const),
    }
  }

  async triage(htxCode: string, actorId: string, runId: string, action: TriageAction, reasonCode: TriageReasonCode): Promise<{ id: string; status: 'failed' | 'dismissed' }> {
    // `retry` hands the run back to the sweeper, which is off: refuse instead of promising a retry nobody will make. `dismiss` needs no sweeper.
    if (action === 'retry' && !this.deps.retryEnabled()) throw new ConflictError('RETRY_DISABLED', 'Thử lại tự động đang tắt.')
    // A malformed id is the same 404 as an unknown one or another cooperative's.
    if (!UUID_RE.test(runId)) throw new NotFoundError('Không tìm thấy.')
    const result = await this.deps.store.triage(htxCode, runId.toLowerCase(), actorId, action, reasonCode)
    if (result.outcome === 'not_found') throw new NotFoundError('Không tìm thấy.')
    if (result.outcome === 'not_triageable') throw new ConflictError('RUN_NOT_TRIAGEABLE', 'Lượt chạy này không còn ở trạng thái có thể xử lý.')
    return { id: runId.toLowerCase(), status: action === 'retry' ? 'failed' : 'dismissed' }
  }
}
