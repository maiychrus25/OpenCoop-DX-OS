// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { assertLifecycleOn, lifecycleService } from '@/lib/api/document-lifecycle'

const closeSchema = z.object({
  decisions: z.array(z.object({ document_id: z.string().min(1).max(100), decision: z.enum(['ARCHIVE', 'DISCARD_REQUEST']) })).max(1000),
  note: z.string().trim().max(1000).nullish(),
})

/** Closing deletes nothing: every document gets one decision and is kept read-only in ARCHIVES. */
export const POST = withErrorHandler(async (req: Request, context: { params: Promise<{ id: string }> }) => {
  assertLifecycleOn() // before the sign-in: with the switch off nothing reads the session or the database
  const tenant = await requireTenant()
  const { id } = await context.params
  const body = closeSchema.parse(await req.json().catch(() => null))
  await lifecycleService().closeSpace(tenant, id, body.decisions.map((d) => ({ documentId: d.document_id, decision: d.decision })), body.note ?? null)
  return NextResponse.json({ data: { space_id: id, status: 'CLOSED' } })
})
