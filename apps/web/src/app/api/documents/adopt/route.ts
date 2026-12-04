// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { assertLifecycleOn, lifecycleService } from '@/lib/api/document-lifecycle'

const adoptSchema = z.object({
  key: z.string().min(1).max(1024),
  title: z.string().trim().min(1).max(200).optional(),
})

/** Copies one flat file into the immutable store as version 1 (a draft); the flat key is never pointed at and never changed. */
export const POST = withErrorHandler(async (req: Request) => {
  assertLifecycleOn() // before the sign-in: with the switch off nothing reads the session or the database
  const tenant = await requireTenant()
  const body = adoptSchema.parse(await req.json().catch(() => null))
  return NextResponse.json({ data: await lifecycleService().adopt(tenant, body) }, { status: 201 })
})
