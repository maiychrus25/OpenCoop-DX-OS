// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { quickNotes } from '@/application/notes/quick-note-services'
import { TRIAGE_STATES } from '@/domain/notes/quick-note-rules'
import { noteOwner } from '@/lib/api/note-owner'
import { jsonBody } from '@/lib/api/route-helpers'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { requireQuickNotes } from '@/lib/flags/quick-notes'

export const dynamic = 'force-dynamic'

const listSchema = z.object({
  state: z.enum(TRIAGE_STATES).optional(),
  limit: z.coerce.number().optional(),
  offset: z.coerce.number().optional(),
})
// strict: a body that names a cooperative, user or role is refused, never read.
const createSchema = z.object({ content: z.string(), tags: z.array(z.string()).optional() }).strict()

/** The caller's own notes, newest first. The owner is the session's (cooperative, user, role); the query never names one. */
async function list(request: Request) {
  requireQuickNotes()
  const tenant = await requireTenant()
  const owner = noteOwner(tenant)
  const params = new URL(request.url).searchParams
  const query = listSchema.parse({ state: params.get('state') ?? undefined, limit: params.get('limit') ?? undefined, offset: params.get('offset') ?? undefined })
  return NextResponse.json({ data: { notes: await quickNotes().list(owner, query) } })
}

async function create(request: Request) {
  requireQuickNotes()
  const tenant = await requireTenant()
  const owner = noteOwner(tenant)
  const body = createSchema.parse(await jsonBody(request))
  return NextResponse.json({ data: await quickNotes().create(owner, body) }, { status: 201 })
}

export const GET = withErrorHandler(list)
export const POST = withErrorHandler(create)
