// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { jsonBody, paramOf, requireRole } from '@/lib/api/route-helpers'
import { assertHpdiAssessmentEnabled, answersSchema, hpdiMiniContext } from '@/lib/api/hpdi-mini-route'
import { requireTenant } from '@/lib/api/tenant'

export const dynamic = 'force-dynamic'

async function put(request: Request, context: unknown) {
  assertHpdiAssessmentEnabled()
  const tenant = await requireTenant()
  requireRole(tenant, 'manager', 'officer', 'accountant')
  const { who, useCase } = hpdiMiniContext(tenant)
  const answers = answersSchema.parse(await jsonBody(request))
  return NextResponse.json({ data: await useCase.putResponse(who, await paramOf(context), answers) })
}

export const PUT = withErrorHandler(put)
