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
  const names = result.items.some((t) => t.ownerUserId) ? await careOwnerNames(tenant.htxCode) : new Map<string, string>()
  const items = result.items.map((t) => ({ ...t, dataStatus: rowProvenance(demo, t.dataStatus), ownerName: (t.ownerUserId && names.get(t.ownerUserId)) || null }))
  return NextResponse.json({ data: { ...result, items } })
}

export const GET = withErrorHandler(get)
