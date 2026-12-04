// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { careTicketOps } from '@/application/care/care-services'
import { requireCareStaff, sessionIdOf } from '@/lib/api/care-staff'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { requireCareTickets } from '@/lib/flags/care-tickets'

async function post(request: Request, context: unknown) {
  requireCareTickets()
  const tenant = await requireCareStaff()
  const ticketId = await sessionIdOf(context)
  const body = (await request.json().catch(() => ({}))) as { reason_code?: unknown }
  await careTicketOps().reopen(tenant.htxCode, ticketId, { id: tenant.userId, role: tenant.role }, body.reason_code)
  return NextResponse.json({ data: { ok: true } })
}

export const POST = withErrorHandler(post)
