// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { dxJourney } from '@/application/dx-journey/dx-journey-services'
import { requireRole } from '@/lib/api/route-helpers'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { requireDxJourney } from '@/lib/flags/dx-journey'

export const dynamic = 'force-dynamic'

// No query parameter at all: the cooperative and the person come from the session.
const noQuery = z.object({}).strict()

/** The people, goals and tasks the quick-win step accepts. Manager only (the others cannot record); the role is checked before the query. */
async function choices(request: Request) {
  requireDxJourney()
  const tenant = await requireTenant()
  requireRole(tenant, 'manager')
  noQuery.parse(Object.fromEntries(new URL(request.url).searchParams))
  return NextResponse.json({ data: await dxJourney().choices({ htxCode: tenant.htxCode, htxProfileId: tenant.htxProfileId, userId: tenant.userId }) })
}

export const GET = withErrorHandler(choices)
