// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { jsonBody, paramOf, requireRole } from '@/lib/api/route-helpers'
import { NotFoundError } from '@/domain/errors'
import { DSR_IDENTITY_CHECKS } from '@/domain/governance/data-subject-request'
import { isDataLifecycleEnabled } from '@/lib/flags/data-lifecycle'
import { prisma } from '@/infrastructure/db/prisma.client'
import { PrismaDataSubjectRequestRepository } from '@/infrastructure/db/governance/PrismaDataSubjectRequestRepository'

export const dynamic = 'force-dynamic'

const bodySchema = z.object({ identity_check: z.enum(DSR_IDENTITY_CHECKS) }).strict()

/** Behind DXOS_DATA_LIFECYCLE. A manager states how the person's identity was checked; only a received request can be verified. */
async function verify(request: Request, context: unknown) {
  if (!isDataLifecycleEnabled()) throw new NotFoundError()
  const tenant = await requireTenant()
  requireRole(tenant, 'manager')
  const id = await paramOf(context)
  const body = bodySchema.parse(await jsonBody(request))
  const data = await new PrismaDataSubjectRequestRepository(prisma).verify({
    htxId: tenant.htxProfileId,
    id,
    identityCheck: body.identity_check,
    verifiedBy: tenant.userId,
  })
  return NextResponse.json({ data })
}

export const POST = withErrorHandler(verify)
