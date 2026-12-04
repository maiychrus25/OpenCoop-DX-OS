// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { ChatSessionService } from '@/application/agent/session/ChatSessionService'
import { RetryDueWorkflowRuns } from '@/application/workflow-core/RetryDueWorkflowRuns'
import { WorkflowCoreService } from '@/application/workflow-core/WorkflowCoreService'
import { PostgresChatSessionRepository } from '@/infrastructure/db/agent/PostgresChatSessionRepository'
import { PrismaTelegramRepository } from '@/infrastructure/db/telegram/PrismaTelegramRepository'
import { PostgresWorkflowCoreStore } from '@/infrastructure/db/workflow-core/PostgresWorkflowCoreStore'
import { CoreAppNotifier } from '@/infrastructure/apps/CoreAppNotifier'
import { requireWorkflowRetry } from '@/lib/flags/workflow-retry'
import { requireAgentCaller } from '@/lib/api/internal-agent-auth'
import { defaultWorkflowCallerDeps, resolveWorkflowHtx } from '@/lib/api/internal-workflow-auth'
import { withErrorHandler } from '@/lib/api/withErrorHandler'

export const dynamic = 'force-dynamic'

// Unknown keys are stripped: the cooperative never comes from the body, only from the agent token.
const bodySchema = z.object({ limit: z.number().int().min(1).max(50).default(20) })

const store = new PostgresWorkflowCoreStore()
const retry = new RetryDueWorkflowRuns({
  store,
  service: new WorkflowCoreService({
    store,
    notifier: new CoreAppNotifier(),
    sessions: new ChatSessionService(new PostgresChatSessionRepository()),
    telegram: new PrismaTelegramRepository(),
  }),
  apps: {
    manifestOf: async (appId) => (await defaultWorkflowCallerDeps.findApp(appId))?.manifest ?? null,
    resolveHtx: (appId, htxCode) => resolveWorkflowHtx(appId, htxCode),
  },
})

/** The agent's 5-minute sweep: retries this cooperative's due workflow-core runs. 404 while `DXOS_WORKFLOW_RETRY` is off. */
async function postRetryDue(request: Request) {
  requireWorkflowRetry() // before any token or database read
  const caller = await requireAgentCaller(request)
  const { limit } = bodySchema.parse((await request.json().catch(() => ({}))) ?? {})
  return NextResponse.json({ data: await retry.execute(caller.htxCode, limit) })
}

export const POST = withErrorHandler(postRetryDue)
