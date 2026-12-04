// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { quickNotes } from '@/application/notes/quick-note-services'
import { noteIdOf, noteOwner } from '@/lib/api/note-owner'
import { jsonBody } from '@/lib/api/route-helpers'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { requireQuickNotes } from '@/lib/flags/quick-notes'

export const dynamic = 'force-dynamic'

// strict: a body that names a cooperative, user or role is refused, never read. The state is checked by the domain (converted is 422).
const patchSchema = z.object({ content: z.string().optional(), tags: z.array(z.string()).optional(), state: z.string().optional() }).strict()

async function patch(request: Request, context: unknown) {
  requireQuickNotes()
  const tenant = await requireTenant()
  const owner = noteOwner(tenant)
  const id = await noteIdOf(context)
  const body = patchSchema.parse(await jsonBody(request))
  return NextResponse.json({ data: await quickNotes().update(owner, id, body) })
}

/** Archives the note (triage_state = 'archived'); nothing is hard-deleted in this wave. */
async function archive(_request: Request, context: unknown) {
  requireQuickNotes()
  const tenant = await requireTenant()
  const owner = noteOwner(tenant)
  const id = await noteIdOf(context)
  return NextResponse.json({ data: await quickNotes().archive(owner, id) })
}

export const PATCH = withErrorHandler(patch)
export const DELETE = withErrorHandler(archive)
