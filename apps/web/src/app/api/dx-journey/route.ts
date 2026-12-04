// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { dxJourney } from '@/application/dx-journey/dx-journey-services'
import { requireRole } from '@/lib/api/route-helpers'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { requireDxJourney } from '@/lib/flags/dx-journey'

export const dynamic = 'force-dynamic'

/** The current cycle, what blocks the next stage, the growth gate and the earlier cycles. The cooperative and the person come from the session. */
async function overview() {
  requireDxJourney()
  const tenant = await requireTenant()
  requireRole(tenant, 'manager', 'officer', 'accountant')
  return NextResponse.json({ data: await dxJourney().overview({ htxCode: tenant.htxCode, htxProfileId: tenant.htxProfileId, userId: tenant.userId }) })
}

export const GET = withErrorHandler(overview)
