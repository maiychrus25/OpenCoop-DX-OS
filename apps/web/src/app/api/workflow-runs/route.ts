// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { requireWorkflowRuns } from '@/lib/flags/workflow-runs'
import { workflowRunService } from '@/lib/api/workflow-runs'
import { requireRole } from '@/lib/api/route-helpers'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'

export const dynamic = 'force-dynamic'

/** The runs of the caller's cooperative, newest first, 50 a page (manager only; 404 while `DXOS_WORKFLOW_RUNS` is off). */
async function listRuns(request: Request) {
  requireWorkflowRuns()
  const tenant = await requireTenant()
  requireRole(tenant, 'manager')
  const q = new URL(request.url).searchParams
  return NextResponse.json({ data: await workflowRunService().list(tenant.htxCode, { status: q.get('status'), op: q.get('op'), cursor: q.get('cursor') }) })
}

export const GET = withErrorHandler(listRuns)
