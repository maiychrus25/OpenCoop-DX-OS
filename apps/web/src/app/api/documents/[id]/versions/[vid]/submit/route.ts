// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { assertLifecycleOn, lifecycleService } from '@/lib/api/document-lifecycle'

/** Only the author sends a draft to review, and only once the scanner has found the object clean. */
export const POST = withErrorHandler(async (_req: Request, context: { params: Promise<{ id: string; vid: string }> }) => {
  assertLifecycleOn() // before the sign-in: with the switch off nothing reads the session or the database
  const tenant = await requireTenant()
  const { id, vid } = await context.params
  return NextResponse.json({ data: await lifecycleService().submitVersion(tenant, id, vid) })
})
