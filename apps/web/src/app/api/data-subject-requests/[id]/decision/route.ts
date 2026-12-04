// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { jsonBody, paramOf, requireRole } from '@/lib/api/route-helpers'
import { NotFoundError } from '@/domain/errors'
import { DSR_REFUSAL_REASONS, DataSubjectRequestOnHoldError } from '@/domain/governance/data-subject-request'
import { isDataLifecycleEnabled } from '@/lib/flags/data-lifecycle'
import { prisma } from '@/infrastructure/db/prisma.client'
import { PrismaDataSubjectRequestRepository } from '@/infrastructure/db/governance/PrismaDataSubjectRequestRepository'

export const dynamic = 'force-dynamic'

const bodySchema = z.object({
  outcome: z.enum(['fulfilled', 'refused']),
  refusal_reason: z.enum(DSR_REFUSAL_REASONS).optional(),
}).strict()

/**
 * Behind DXOS_DATA_LIFECYCLE. "fulfilled" records that a manager states the request was carried out: the system deletes, exports and
 * changes nothing. A delete request under a legal hold stays on_hold and the answer is a plain 409; a hold that cannot be read is a 503.
 */
async function decision(request: Request, context: unknown) {
  if (!isDataLifecycleEnabled()) throw new NotFoundError()
  const tenant = await requireTenant()
  requireRole(tenant, 'manager')
  const id = await paramOf(context)
  const body = bodySchema.parse(await jsonBody(request))
  const result = await new PrismaDataSubjectRequestRepository(prisma).decide({
    htxId: tenant.htxProfileId,
    id,
    outcome: body.outcome,
    refusalReason: body.refusal_reason,
    decidedBy: tenant.userId,
  })
  if (result.onHold) throw new DataSubjectRequestOnHoldError()
  return NextResponse.json({ data: result.request })
}

export const POST = withErrorHandler(decision)
