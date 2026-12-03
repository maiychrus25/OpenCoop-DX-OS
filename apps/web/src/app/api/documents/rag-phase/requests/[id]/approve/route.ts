// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { assertLifecycleOn, ragService } from '@/lib/api/document-lifecycle'

/** Manager only, and never the one who asked: the difference is measured again and written with both names. */
export const POST = withErrorHandler(async (_req: Request, context: { params: Promise<{ id: string }> }) => {
  const tenant = await requireTenant()
  assertLifecycleOn()
  const { id } = await context.params
  return NextResponse.json({ data: await ragService().approve(tenant, id) })
})
