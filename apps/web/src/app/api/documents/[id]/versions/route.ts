// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { assertLifecycleOn, lifecycleService } from '@/lib/api/document-lifecycle'

const versionSchema = z.object({
  file_name: z.string().min(1).max(255),
  content_type: z.string().min(1).max(255),
  change_note: z.string().trim().max(1000).nullish(),
})

/** A new DRAFT version with its own immutable key, and a signed POST policy (15 minutes) that accepts exactly that key and type. */
export const POST = withErrorHandler(async (req: Request, context: { params: Promise<{ id: string }> }) => {
  assertLifecycleOn() // before the sign-in: with the switch off nothing reads the session or the database
  const tenant = await requireTenant()
  const { id } = await context.params
  const body = versionSchema.parse(await req.json().catch(() => null))
  const data = await lifecycleService().startVersion(tenant, id, { fileName: body.file_name, contentType: body.content_type, changeNote: body.change_note ?? null })
  return NextResponse.json({ data }, { status: 201 })
})
