// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { jsonBody, paramOf, requireRole } from '@/lib/api/route-helpers'
import { NotFoundError } from '@/domain/errors'
import { isDataLifecycleEnabled } from '@/lib/flags/data-lifecycle'
import { prisma } from '@/infrastructure/db/prisma.client'
import { PrismaDataSubjectRequestRepository } from '@/infrastructure/db/governance/PrismaDataSubjectRequestRepository'
import { PrismaSubjectExportSource } from '@/infrastructure/db/governance/PrismaSubjectExportSource'
import { PrismaSubjectExportAudit } from '@/infrastructure/db/governance/PrismaSubjectExportAudit'
import { ExportSubjectDataUseCase } from '@/application/governance/ExportSubjectDataUseCase'

export const dynamic = 'force-dynamic'

const bodySchema = z.object({}).strict()

/**
 * Behind DXOS_DATA_LIFECYCLE. The export of a verified access/export request for a household, answered as JSON (no file is stored,
 * no link is made). The export module decides what leaves; this route filters nothing. The request keeps its status.
 */
async function exportSubject(request: Request, context: unknown) {
  if (!isDataLifecycleEnabled()) throw new NotFoundError()
  const tenant = await requireTenant()
  requireRole(tenant, 'manager')
  const id = await paramOf(context)
  bodySchema.parse(await jsonBody(request))
  const useCase = new ExportSubjectDataUseCase(
    new PrismaDataSubjectRequestRepository(prisma),
    new PrismaSubjectExportSource(prisma),
    new PrismaSubjectExportAudit(prisma),
  )
  const data = await useCase.execute({ htxId: tenant.htxProfileId, id, actorId: tenant.userId })
  return NextResponse.json({ data })
}

export const POST = withErrorHandler(exportSubject)
