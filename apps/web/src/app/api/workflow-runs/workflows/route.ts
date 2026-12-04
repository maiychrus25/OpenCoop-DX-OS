// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { requireWorkflowRuns } from '@/lib/flags/workflow-runs'
import { workflowRunService } from '@/lib/api/workflow-runs'
import { requireRole } from '@/lib/api/route-helpers'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'

export const dynamic = 'force-dynamic'

/** The workflows the installed apps declare, with their version (manager only). It reads manifests; the editor stays a draft that cannot be published. */
async function listWorkflows() {
  requireWorkflowRuns()
  const tenant = await requireTenant()
  requireRole(tenant, 'manager')
  return NextResponse.json({ data: await workflowRunService().workflows(tenant.htxCode) })
}

export const GET = withErrorHandler(listWorkflows)
