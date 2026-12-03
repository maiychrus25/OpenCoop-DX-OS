// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { assertLifecycleOn, lifecycleService } from '@/lib/api/document-lifecycle'

export const dynamic = 'force-dynamic'

/** The managed documents the role may see. Officer and manager only: accountant and farmer get 403. */
export const GET = withErrorHandler(async () => {
  assertLifecycleOn() // before the sign-in: with the switch off nothing reads the session or the database
  const tenant = await requireTenant()
  return NextResponse.json({ data: await lifecycleService().catalog(tenant) })
})
