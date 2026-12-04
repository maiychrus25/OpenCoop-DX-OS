// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { DOCUMENT_LEVELS } from '@/domain/document/document-classification'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { assertLifecycleOn, lifecycleService } from '@/lib/api/document-lifecycle'

const classificationSchema = z.object({
  classification: z.enum(DOCUMENT_LEVELS),
  ai_allowed: z.boolean().optional(),
  reason: z.string().trim().max(500).optional(),
})

/** Manager only. Lowering the level needs a reason. A document without a label stays CONFIDENTIAL and never reaches the assistant. */
export const PUT = withErrorHandler(async (req: Request, context: { params: Promise<{ id: string }> }) => {
  assertLifecycleOn() // before the sign-in: with the switch off nothing reads the session or the database
  const tenant = await requireTenant()
  const { id } = await context.params
  const body = classificationSchema.parse(await req.json().catch(() => null))
  return NextResponse.json({ data: await lifecycleService().classify(tenant, id, { classification: body.classification, aiAllowed: body.ai_allowed, reason: body.reason }) })
})
