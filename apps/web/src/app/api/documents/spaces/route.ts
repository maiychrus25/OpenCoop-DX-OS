// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { assertLifecycleOn, lifecycleService } from '@/lib/api/document-lifecycle'

const spaceSchema = z.object({
  zone: z.enum(['PROJECTS', 'AREAS']),
  name: z.string().trim().min(1).max(120),
  due_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
})

const present = (space: { id: string; zone: string; name: string; slug: string; ownerUserId: string; dueOn: string | null; status: string }) =>
  ({ id: space.id, zone: space.zone, name: space.name, slug: space.slug, owner_user_id: space.ownerUserId, due_on: space.dueOn, status: space.status })

export const GET = withErrorHandler(async () => {
  assertLifecycleOn() // before the sign-in: with the switch off nothing reads the session or the database
  const tenant = await requireTenant()
  return NextResponse.json({ data: (await lifecycleService().listSpaces(tenant)).map(present) })
})

/** Manager only; the owner is the manager who creates it. */
export const POST = withErrorHandler(async (req: Request) => {
  assertLifecycleOn() // before the sign-in: with the switch off nothing reads the session or the database
  const tenant = await requireTenant()
  const body = spaceSchema.parse(await req.json().catch(() => null))
  const space = await lifecycleService().createSpace(tenant, { zone: body.zone, name: body.name, dueOn: body.due_on ?? null })
  return NextResponse.json({ data: present(space) }, { status: 201 })
})
