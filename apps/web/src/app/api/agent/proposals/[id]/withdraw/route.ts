// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { WithdrawMoneyRequestUseCase } from '@/application/agent/WithdrawMoneyRequestUseCase'
import { PrismaProposalRepository } from '@/infrastructure/db/agent/PrismaProposalRepository'
import { paramOf } from '@/lib/api/route-helpers'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'

const proposalIdSchema = z.string().uuid()

/** The sender takes back their own open money request. Anyone else, and any other kind of proposal, gets 404. */
async function withdrawRequest(_request: Request, context: unknown) {
  const tenant = await requireTenant()
  const id = proposalIdSchema.safeParse(await paramOf(context))
  if (!id.success) return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'Mã đề xuất không hợp lệ' } }, { status: 400 })
  await new WithdrawMoneyRequestUseCase(new PrismaProposalRepository()).execute({ tenant, userName: tenant.userName ?? tenant.userId, proposalId: id.data })
  return NextResponse.json({ data: { id: id.data, status: 'rejected' } })
}

export const POST = withErrorHandler(withdrawRequest)
