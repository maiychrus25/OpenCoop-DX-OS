// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { careTicketOps } from '@/application/care/care-services'
import { ForbiddenError } from '@/domain/errors'
import { requireCareStaff } from '@/lib/api/care-staff'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { requireCareTickets } from '@/lib/flags/care-tickets'

const querySchema = z.object({ from: z.string(), to: z.string() })

export const dynamic = 'force-dynamic'

async function get(request: Request) {
  requireCareTickets()
  const tenant = await requireCareStaff()
  if (tenant.role !== 'manager') throw new ForbiddenError('Forbidden')
  const { from, to } = querySchema.parse(Object.fromEntries(new URL(request.url).searchParams))
  return NextResponse.json({ data: await careTicketOps().stats(tenant.htxCode, from, to) })
}

export const GET = withErrorHandler(get)
