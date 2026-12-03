// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { RAG_PHASES } from '@/domain/document/rag-scope'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { assertLifecycleOn, ragService } from '@/lib/api/document-lifecycle'

export const dynamic = 'force-dynamic'

const requestSchema = z.object({ to_phase: z.enum(RAG_PHASES) })

/** Manager only: the phase the assistant reads in (A, B or C), the pending request and the record of past changes. */
export const GET = withErrorHandler(async () => {
  const tenant = await requireTenant()
  assertLifecycleOn()
  return NextResponse.json({ data: await ragService().status(tenant) })
})

/** Manager only: asks for one step. A different manager approves it. */
export const POST = withErrorHandler(async (req: Request) => {
  const tenant = await requireTenant()
  assertLifecycleOn()
  const body = requestSchema.parse(await req.json().catch(() => null))
  return NextResponse.json({ data: await ragService().requestChange(tenant, body.to_phase) }, { status: 201 })
})
