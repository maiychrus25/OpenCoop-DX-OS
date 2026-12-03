// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { assertLifecycleOn, lifecycleService } from '@/lib/api/document-lifecycle'

/** The author asks the server to read the uploaded object; the hash and the size stored are the server's own. */
export const POST = withErrorHandler(async (_req: Request, context: { params: Promise<{ id: string; vid: string }> }) => {
  assertLifecycleOn() // before the sign-in: with the switch off nothing reads the session or the database
  const tenant = await requireTenant()
  const { id, vid } = await context.params
  return NextResponse.json({ data: await lifecycleService().completeVersion(tenant, id, vid) })
})
