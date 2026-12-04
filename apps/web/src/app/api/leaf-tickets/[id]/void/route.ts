// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api/tenant'
import { requireRecentAuth } from '@/lib/api/recent-auth'
import { answerWithMoneyRequest } from '@/lib/api/money-request'
import { isTwoPersonMoneyEnabled } from '@/lib/flags/two-person-money'
import { TenantGuard } from '@/lib/api/tenant-guard'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { jsonBody, paramOf, requireRole } from '@/lib/api/route-helpers'
import { leafTicketVoidSchema } from '@/lib/validations/weighing.schema'
import { VoidFreshLeafTicketUseCase } from '@/application/weighing/VoidFreshLeafTicketUseCase'
import { PrismaFreshLeafTicketRepository } from '@/infrastructure/db/weighing/PrismaFreshLeafTicketRepository'

async function voidTicket(request: Request, context: unknown) {
  const tenant = await requireTenant()
  requireRole(tenant, 'accountant', 'manager')
  await requireRecentAuth()
  const id = await paramOf(context)
  const { reason } = leafTicketVoidSchema.parse(await jsonBody(request))
  await new TenantGuard(tenant).leafTicket(id)
  // Two people for money: store a request for a different manager to approve; nothing is written here.
  if (isTwoPersonMoneyEnabled()) return answerWithMoneyRequest(tenant, 'ticket.void', { ticket_id: id, reason })
  return NextResponse.json({ data: await new VoidFreshLeafTicketUseCase(new PrismaFreshLeafTicketRepository()).execute(tenant, id, reason) })
}

export const POST = withErrorHandler(voidTicket)
