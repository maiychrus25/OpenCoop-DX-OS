// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { jsonBody, requireRole } from '@/lib/api/route-helpers'
import { NotFoundError } from '@/domain/errors'
import { DSR_CHANNELS, DSR_KINDS, DSR_STATUSES, DSR_SUBJECT_TYPES } from '@/domain/governance/data-subject-request'
import { isDataLifecycleEnabled } from '@/lib/flags/data-lifecycle'
import { prisma } from '@/infrastructure/db/prisma.client'
import { PrismaDataSubjectRequestRepository } from '@/infrastructure/db/governance/PrismaDataSubjectRequestRepository'

export const dynamic = 'force-dynamic'

// Ids and codes only: no free text can be sent, so none can reach the append-only audit log.
const bodySchema = z.object({
  kind: z.enum(DSR_KINDS),
  subject_type: z.enum(DSR_SUBJECT_TYPES),
  subject_id: z.string().trim().min(1).max(100),
  received_via: z.enum(DSR_CHANNELS),
}).strict()

const querySchema = z.object({
  status: z.enum(DSR_STATUSES).optional(),
  kind: z.enum(DSR_KINDS).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(50),
  cursor: z.string().min(1).max(64).nullable().default(null),
})

/** Behind DXOS_DATA_LIFECYCLE: the switch is read before the session, so with it off the route is the same 404 for everyone. */
async function create(request: Request) {
  if (!isDataLifecycleEnabled()) throw new NotFoundError()
  const tenant = await requireTenant()
  requireRole(tenant, 'manager')
  const body = bodySchema.parse(await jsonBody(request))
  const data = await new PrismaDataSubjectRequestRepository(prisma).record({
    htxId: tenant.htxProfileId,
    htxCode: tenant.htxCode,
    kind: body.kind,
    subjectType: body.subject_type,
    subjectId: body.subject_id,
    receivedVia: body.received_via,
    requestedBy: tenant.userId,
  })
  return NextResponse.json({ data }, { status: 201 })
}

async function list(request: Request) {
  if (!isDataLifecycleEnabled()) throw new NotFoundError()
  const tenant = await requireTenant()
  requireRole(tenant, 'manager')
  const params = new URL(request.url).searchParams
  const query = querySchema.parse({
    status: params.get('status') ?? undefined,
    kind: params.get('kind') ?? undefined,
    limit: params.get('limit') ?? undefined,
    cursor: params.get('cursor'),
  })
  const data = await new PrismaDataSubjectRequestRepository(prisma).list({ htxId: tenant.htxProfileId, ...query })
  return NextResponse.json({ data })
}

export const POST = withErrorHandler(create)
export const GET = withErrorHandler(list)
