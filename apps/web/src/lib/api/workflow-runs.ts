// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { WorkflowRunService } from '@/application/workflow-core/WorkflowRunService'
import { PrismaInstalledAppRepository } from '@/infrastructure/db/repositories/prisma-installed-app-repository'
import { PostgresWorkflowRunStore } from '@/infrastructure/db/workflow-core/PostgresWorkflowRunStore'
import { isWorkflowRetryEnabled } from '@/lib/flags/workflow-retry'

let service: WorkflowRunService | undefined

/** The run ledger service of the five `/api/workflow-runs` routes. Each route first calls `requireWorkflowRuns()`, `requireTenant()` and `requireRole(tenant, 'manager')`. */
export function workflowRunService(): WorkflowRunService {
  service ??= new WorkflowRunService({
    store: new PostgresWorkflowRunStore(),
    isEnabledFor: (appId, htxCode) => new PrismaInstalledAppRepository().isEnabledFor(appId, htxCode),
    retryEnabled: isWorkflowRetryEnabled,
  })
  return service
}
