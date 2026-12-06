// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { careOwnerNames, careTicketOps } from '@/application/care/care-services'
import { rowProvenance } from '@/domain/shared/data-provenance'
import { isTopicFilter } from '@/infrastructure/db/care/PostgresCareTicketOps'
import { requireCareStaff } from '@/lib/api/care-staff'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { requireCareTickets } from '@/lib/flags/care-tickets'
import { isDemoInstallation } from '@/lib/flags/two-person-money'

const querySchema = z.object({
  status: z.enum(['open', 'closed']).default('open'),
  sla: z.enum(['warning', 'breached']).optional(),
  topic: z.string().refine(isTopicFilter).optional(),
  owner: z.literal('me').optional(),
  cursor: z.coerce.number().int().min(0).max(1_000_000).default(0),
})

export const dynamic = 'force-dynamic'

async function get(request: Request) {
  requireCareTickets()
  const tenant = await requireCareStaff()
  const params = Object.fromEntries(new URL(request.url).searchParams)
  const query = querySchema.parse(params)
  // The sla filter looks at open tickets only (closed ones have no running clock to warn about).
  const result = await careTicketOps().list(tenant.htxCode, {
    status: query.sla ? 'open' : query.status,
    sla: query.sla,
    topic: query.topic,
    ownerUserId: query.owner === 'me' ? tenant.userId : undefined,
    cursor: query.cursor,
  })
  const demo = isDemoInstallation()
  // Names come from the manager-only directory: an officer gets only their own, and nothing is asked when no ticket needs a name.
  const named = (t: { ownerUserId: string | null }) => t.ownerUserId !== null && (tenant.role === 'manager' || t.ownerUserId === tenant.userId)
  const names = result.items.some(named) ? await careOwnerNames(tenant.htxCode, { id: tenant.userId, role: tenant.role }) : new Map<string, string>()
  const items = result.items.map((t) => ({ ...t, dataStatus: rowProvenance(demo, t.dataStatus), ownerName: (named(t) && names.get(t.ownerUserId as string)) || null }))
  return NextResponse.json({ data: { ...result, items } })
}

export const GET = withErrorHandler(get)
