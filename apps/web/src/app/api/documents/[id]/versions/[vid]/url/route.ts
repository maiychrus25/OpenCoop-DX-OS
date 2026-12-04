// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { assertLifecycleOn, lifecycleService } from '@/lib/api/document-lifecycle'

export const dynamic = 'force-dynamic'

/** The only way to read the content of a version: role, state, scan verdict and level are checked before a URL is signed. */
export const GET = withErrorHandler(async (_req: Request, context: { params: Promise<{ id: string; vid: string }> }) => {
  assertLifecycleOn() // before the sign-in: with the switch off nothing reads the session or the database
  const tenant = await requireTenant()
  const { id, vid } = await context.params
  return NextResponse.json({ data: await lifecycleService().versionUrl(tenant, id, vid) })
})
