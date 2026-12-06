// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { jsonBody, requireRole } from '@/lib/api/route-helpers'
import { NotFoundError } from '@/domain/errors'
import { isAnomalyDrilldownEnabled } from '@/lib/flags/anomaly-drilldown'
import { verifyTaskBodySchema } from '@/application/anomaly/VerifyTaskUseCase'
import { verifyTask } from '@/application/anomaly/verify-task-services'

export const dynamic = 'force-dynamic'

/**
 * A manager opens one verification task for one anomaly hypothesis, for a named person (DXOS_ANOMALY_DRILLDOWN; WP18-02, question 20).
 * The body is the signal, the window, the person and the due day, strict; the title and the "done when" text are the server's. The task is
 * made the way a note becomes a task: a user-origin proposal confirmed by the same manager in this request. 201 when this request made the
 * task, 200 with the existing one when the hypothesis already has one.
 */
async function openVerifyTask(request: Request) {
  // The flag is checked before the session, so with it off the route is the same 404 for everyone.
  if (!isAnomalyDrilldownEnabled()) throw new NotFoundError()
  const tenant = await requireTenant()
  // Manager only, before the body is read.
  requireRole(tenant, 'manager')
  const body = verifyTaskBodySchema.parse(await jsonBody(request))
  const result = await verifyTask().execute(tenant, body)
  return NextResponse.json(
    { data: { hypothesis_id: result.hypothesisId, proposal: result.proposal, task: result.task } },
    { status: result.created ? 201 : 200 }
  )
}

export const POST = withErrorHandler(openVerifyTask)
