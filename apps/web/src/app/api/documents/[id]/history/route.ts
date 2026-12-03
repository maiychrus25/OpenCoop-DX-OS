// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { assertLifecycleOn, lifecycleService } from '@/lib/api/document-lifecycle'

export const dynamic = 'force-dynamic'

/** Publications in time order, and the versions the role may see. Ids only: names come from the identity provider when shown. */
export const GET = withErrorHandler(async (_req: Request, context: { params: Promise<{ id: string }> }) => {
  const tenant = await requireTenant()
  assertLifecycleOn()
  const { id } = await context.params
  return NextResponse.json({ data: await lifecycleService().history(tenant, id) })
})
