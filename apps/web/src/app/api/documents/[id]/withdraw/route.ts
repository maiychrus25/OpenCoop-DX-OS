// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { assertLifecycleOn, idempotencyKeyOf, lifecycleService } from '@/lib/api/document-lifecycle'

const withdrawSchema = z.object({
  expected_current_version_id: z.string().min(1).max(100).nullable(),
  note: z.string().trim().max(1000).nullish(),
})

/** Manager only: the document keeps its versions and has no effective version until a new publish; the assistant then answers "not available". */
export const POST = withErrorHandler(async (req: Request, context: { params: Promise<{ id: string }> }) => {
  const tenant = await requireTenant()
  assertLifecycleOn()
  const { id } = await context.params
  const idempotencyKey = idempotencyKeyOf(req)
  const body = withdrawSchema.parse(await req.json().catch(() => null))
  const data = await lifecycleService().withdraw(tenant, id, { expectedCurrentVersionId: body.expected_current_version_id, note: body.note ?? null, idempotencyKey })
  return NextResponse.json({ data })
})
