// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { ValidationError } from '@/domain/errors'
import { TRIAGE_ACTIONS, TRIAGE_REASON_CODES } from '@/domain/workflow-core/run-view'
import { requireWorkflowRuns } from '@/lib/flags/workflow-runs'
import { workflowRunService } from '@/lib/api/workflow-runs'
import { jsonBody, paramOf, requireRole } from '@/lib/api/route-helpers'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'

export const dynamic = 'force-dynamic'

// No free text: a fixed reason code. Unknown keys are stripped; the cooperative is the session's, never the body's.
const bodySchema = z.object({ action: z.enum(TRIAGE_ACTIONS), reason_code: z.enum(TRIAGE_REASON_CODES) })

/** Decides what happens to a run the system gave up on: `retry` (one more attempt) or `dismiss` (manager only). */
async function triageRun(request: Request, context: unknown) {
  requireWorkflowRuns()
  const tenant = await requireTenant()
  requireRole(tenant, 'manager')
  const parsed = bodySchema.safeParse(await jsonBody(request))
  if (!parsed.success) throw new ValidationError(`Invalid field '${String(parsed.error.issues[0].path[0] ?? 'body')}'`)
  const run = await workflowRunService().triage(tenant.htxCode, tenant.userId, await paramOf(context), parsed.data.action, parsed.data.reason_code)
  return NextResponse.json({ data: run })
}

export const POST = withErrorHandler(triageRun)
