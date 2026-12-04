// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { careTicketOps } from '@/application/care/care-services'
import { requireCareStaff } from '@/lib/api/care-staff'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { requireCareTickets } from '@/lib/flags/care-tickets'

const querySchema = z.object({
  status: z.enum(['open', 'closed']).default('open'),
  sla: z.enum(['warning', 'breached']).optional(),
  cursor: z.coerce.number().int().min(0).max(1_000_000).default(0),
})

async function get(request: Request) {
  requireCareTickets()
  const tenant = await requireCareStaff()
  const params = Object.fromEntries(new URL(request.url).searchParams)
  const query = querySchema.parse(params)
  // The sla filter looks at open tickets only (closed ones have no running clock to warn about).
  const result = await careTicketOps().list(tenant.htxCode, { status: query.sla ? 'open' : query.status, sla: query.sla, cursor: query.cursor })
  // `dataStatus` is read by the Action Hub only (DXOS_ACTION_HUB); this route answers as before it existed.
  return NextResponse.json({ data: { ...result, items: result.items.map(({ dataStatus: _dataStatus, ...item }) => item) } })
}

export const GET = withErrorHandler(get)
