// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { jsonBody, requireRole } from '@/lib/api/route-helpers'
import { assertHpdiAssessmentEnabled, emptyBodySchema, hpdiMiniContext } from '@/lib/api/hpdi-mini-route'
import { requireTenant } from '@/lib/api/tenant'

export const dynamic = 'force-dynamic'

async function state() {
  assertHpdiAssessmentEnabled()
  const tenant = await requireTenant()
  requireRole(tenant, 'manager', 'officer', 'accountant')
  const { who, useCase } = hpdiMiniContext(tenant)
  return NextResponse.json({ data: await useCase.getState(who) })
}

async function start(request: Request) {
  assertHpdiAssessmentEnabled()
  const tenant = await requireTenant()
  requireRole(tenant, 'manager')
  const { who, useCase } = hpdiMiniContext(tenant)
  emptyBodySchema.parse(await jsonBody(request))
  return NextResponse.json({ data: await useCase.start(who) }, { status: 201 })
}

export const GET = withErrorHandler(state)
export const POST = withErrorHandler(start)
