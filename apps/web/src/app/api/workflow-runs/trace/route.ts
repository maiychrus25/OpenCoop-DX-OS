// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { requireWorkflowRuns } from '@/lib/flags/workflow-runs'
import { workflowRunService } from '@/lib/api/workflow-runs'
import { requireRole } from '@/lib/api/route-helpers'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'

export const dynamic = 'force-dynamic'

/** One event followed through its deliveries and runs: error class and status code only, never an error text (manager only). */
async function traceRun(request: Request) {
  requireWorkflowRuns()
  const tenant = await requireTenant()
  requireRole(tenant, 'manager')
  return NextResponse.json({ data: await workflowRunService().trace(tenant.htxCode, new URL(request.url).searchParams.get('correlationId')) })
}

export const GET = withErrorHandler(traceRun)
