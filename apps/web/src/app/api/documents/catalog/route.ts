// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { assertLifecycleOn, lifecycleService } from '@/lib/api/document-lifecycle'

export const dynamic = 'force-dynamic'

/** The managed documents the role may see. Officer and manager only: accountant and farmer get 403. */
export const GET = withErrorHandler(async () => {
  const tenant = await requireTenant()
  assertLifecycleOn()
  return NextResponse.json({ data: await lifecycleService().catalog(tenant) })
})
