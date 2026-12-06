// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api/tenant'
import { requireRecentAuth } from '@/lib/api/recent-auth'
import { answerWithMoneyRequest } from '@/lib/api/money-request'
import { isTwoPersonMoneyEnabled } from '@/lib/flags/two-person-money'
import { TenantGuard } from '@/lib/api/tenant-guard'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { jsonBody, requireRole } from '@/lib/api/route-helpers'
import { adjustmentSchema } from '@/lib/validations/ledger.schema'
import { CreateLedgerAdjustmentUseCase } from '@/application/ledger/SettlementUseCases'
import { PrismaSettlementRepository } from '@/infrastructure/db/ledger/PrismaSettlementRepository'

async function createAdjustment(request: Request) {
  const tenant = await requireTenant()
  // With the two-person rule on, an accountant may also ask; a manager asks too and a different manager approves.
  const twoPerson = isTwoPersonMoneyEnabled()
  if (twoPerson) requireRole(tenant, 'manager', 'accountant')
  else requireRole(tenant, 'manager')
  await requireRecentAuth()
  const body = adjustmentSchema.parse(await jsonBody(request))
  await new TenantGuard(tenant).household(body.household_id)
  if (twoPerson) return answerWithMoneyRequest(tenant, 'ledger.adjust', body)
  return NextResponse.json({ data: await new CreateLedgerAdjustmentUseCase(new PrismaSettlementRepository()).execute(tenant, body) }, { status: 201 })
}

export const POST = withErrorHandler(createAdjustment)
