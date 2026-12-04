// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { jsonBody, paramOf, requireRole } from '@/lib/api/route-helpers'
import { assertHpdiAssessmentEnabled, hpdiMiniContext, submitSchema } from '@/lib/api/hpdi-mini-route'
import { requireTenant } from '@/lib/api/tenant'

export const dynamic = 'force-dynamic'

async function submit(request: Request, context: unknown) {
  assertHpdiAssessmentEnabled()
  const tenant = await requireTenant()
  requireRole(tenant, 'manager')
  const { who, useCase } = hpdiMiniContext(tenant)
  const { rowVersion, ...answers } = submitSchema.parse(await jsonBody(request))
  return NextResponse.json({ data: await useCase.submit(who, await paramOf(context), answers, rowVersion) }, { status: 201 })
}

export const POST = withErrorHandler(submit)
