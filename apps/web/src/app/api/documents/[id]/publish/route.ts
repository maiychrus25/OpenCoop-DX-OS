// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { assertLifecycleOn, idempotencyKeyOf, lifecycleService } from '@/lib/api/document-lifecycle'

// expected_current_version_id has no default: null says "none is published yet", a missing field is a 400.
const publishSchema = z.object({
  version_id: z.string().min(1).max(100),
  expected_current_version_id: z.string().min(1).max(100).nullable(),
  note: z.string().trim().max(1000).nullish(),
})

/** Manager only; needs the `Idempotency-Key` header. A stale expected version is 409; the same key and the same body returns the first result. */
export const POST = withErrorHandler(async (req: Request, context: { params: Promise<{ id: string }> }) => {
  assertLifecycleOn() // before the sign-in: with the switch off nothing reads the session or the database
  const tenant = await requireTenant()
  const { id } = await context.params
  const idempotencyKey = idempotencyKeyOf(req)
  const body = publishSchema.parse(await req.json().catch(() => null))
  const data = await lifecycleService().publish(tenant, id, { versionId: body.version_id, expectedCurrentVersionId: body.expected_current_version_id, note: body.note ?? null, idempotencyKey })
  return NextResponse.json({ data })
})
