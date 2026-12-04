// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { assertLifecycleOn, lifecycleService } from '@/lib/api/document-lifecycle'

const reviewSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  note: z.string().trim().max(1000).nullish(),
})

/** Manager only, and never the author of the version (also with one manager): the draft of a manager waits for another manager. */
export const POST = withErrorHandler(async (req: Request, context: { params: Promise<{ id: string; vid: string }> }) => {
  assertLifecycleOn() // before the sign-in: with the switch off nothing reads the session or the database
  const tenant = await requireTenant()
  const { id, vid } = await context.params
  const body = reviewSchema.parse(await req.json().catch(() => null))
  return NextResponse.json({ data: await lifecycleService().reviewVersion(tenant, id, vid, { decision: body.decision, note: body.note ?? null }) })
})
