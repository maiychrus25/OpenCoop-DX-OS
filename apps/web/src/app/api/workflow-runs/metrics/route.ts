// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { requireWorkflowRuns } from '@/lib/flags/workflow-runs'
import { workflowRunService } from '@/lib/api/workflow-runs'
import { requireRole } from '@/lib/api/route-helpers'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'

export const dynamic = 'force-dynamic'

/** Run counts of the last 24 hours from the ledger only (manager only); with no run in the window the answer is `insufficient_evidence`. */
async function runMetrics() {
  requireWorkflowRuns()
  const tenant = await requireTenant()
  requireRole(tenant, 'manager')
  return NextResponse.json({ data: await workflowRunService().metrics(tenant.htxCode) })
}

export const GET = withErrorHandler(runMetrics)
