// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { logger } from '@/lib/logger'
import { isWorkflowCoreOp, type DueRun, type WorkflowCoreStore } from '@/domain/workflow-core/ops'
import type { WorkflowCoreResult, WorkflowCoreService } from '@/application/workflow-core/WorkflowCoreService'

export interface RetryApps {
  /** The manifest of an installed app, or null. */
  manifestOf(appId: string): Promise<Record<string, unknown> | null>
  /** The cooperative with the app enabled for it, or null (not found, or the app is off for it). */
  resolveHtx(appId: string, htxCode: string): Promise<{ htxCode: string; htxProfileId: string } | null>
}

export type RetryResult = { op: string; day: string; status: WorkflowCoreResult['status'] }

type Deps = { store: Pick<WorkflowCoreStore, 'dueRuns' | 'claim' | 'finish'>; service: Pick<WorkflowCoreService, 'run'>; apps: RetryApps }

function declares(manifest: Record<string, unknown>, op: string): boolean {
  const items = Array.isArray(manifest.workflows) ? (manifest.workflows as { ops?: unknown }[]) : []
  return items.some((w) => Array.isArray(w.ops) && w.ops.includes(op))
}

/**
 * Takes the runs of one cooperative that are due again (failed or limited past their time, or running past the lease) and runs each through the
 * service as a replay of its own key. At-least-once per notification step: the ledger resumes a run at the step not yet sent.
 */
export class RetryDueWorkflowRuns {
  constructor(private readonly deps: Deps) {}

  async execute(htxCode: string, limit: number): Promise<{ picked: number; results: RetryResult[] }> {
    const due = await this.deps.store.dueRuns(htxCode, limit)
    const results: RetryResult[] = []
    for (const run of due) results.push({ op: run.op, day: run.day, status: await this.retry(run) })
    return { picked: due.length, results }
  }

  private async retry(run: DueRun): Promise<WorkflowCoreResult['status']> {
    const { apps, service } = this.deps
    const manifest = run.appId === null ? null : await apps.manifestOf(run.appId)
    const htx = run.appId === null || manifest === null ? null : await apps.resolveHtx(run.appId, run.htxCode)
    if (run.appId === null || manifest === null || htx === null || !isWorkflowCoreOp(run.op) || !declares(manifest, run.op)) {
      return this.end(run, 'app_not_enabled')
    }
    try {
      const result = await service.run(run.op, { appId: run.appId, manifest, ...htx }, { eventId: run.eventId, subject: null, replayDay: run.day })
      return result.status
    } catch (error) {
      // The outbox row is gone, or no workflow declares its topic any more: it can never be verified again, so the run ends instead of being picked for ever.
      if ((error as { code?: string } | null)?.code === 'EVENT_NOT_FOUND') return this.end(run, 'event_not_found')
      // Any other error is already recorded as the run's failure (with its backoff); one bad run does not stop the rest.
      logger.error('workflow-core: a retried run failed', { op: run.op, htxCode: run.htxCode, error })
      return 'failed'
    }
  }

  /** Ends the run as skipped so the sweeper never picks it again. A run that another worker took meanwhile is left to that worker. */
  private async end(run: DueRun, reason: string): Promise<WorkflowCoreResult['status']> {
    const key = { op: run.op, htxCode: run.htxCode, subject: run.subject, day: run.day }
    const claim = await this.deps.store.claim(key, { eventId: run.eventId, appId: run.appId ?? '' })
    if (claim === null) return 'duplicate'
    await this.deps.store.finish(key, claim.attempt, { status: 'skipped', reason })
    return 'skipped'
  }
}
