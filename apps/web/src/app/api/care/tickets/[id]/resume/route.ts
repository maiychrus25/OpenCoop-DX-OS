// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { careTicketOps } from '@/application/care/care-services'
import { requireCareStaff, sessionIdOf } from '@/lib/api/care-staff'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { requireCareTickets } from '@/lib/flags/care-tickets'

async function post(_request: Request, context: unknown) {
  requireCareTickets()
  const tenant = await requireCareStaff()
  const ticketId = await sessionIdOf(context)
  await careTicketOps().resume(tenant.htxCode, ticketId, { id: tenant.userId, role: tenant.role })
  return NextResponse.json({ data: { ok: true } })
}

export const POST = withErrorHandler(post)
