// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { DOCUMENT_KINDS } from '@/domain/document/document-lifecycle'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { assertLifecycleOn, lifecycleService } from '@/lib/api/document-lifecycle'

const createSchema = z.object({
  title: z.string().trim().min(1).max(200),
  zone: z.enum(['PROJECTS', 'AREAS', 'RESOURCES']),
  doc_kind: z.enum(DOCUMENT_KINDS).default('GENERAL'),
  space_id: z.string().min(1).max(100).nullish(),
})

/** A managed document with no version yet; its level starts at CONFIDENTIAL. */
export const POST = withErrorHandler(async (req: Request) => {
  assertLifecycleOn() // before the sign-in: with the switch off nothing reads the session or the database
  const tenant = await requireTenant()
  const body = createSchema.parse(await req.json().catch(() => null))
  const created = await lifecycleService().createDocument(tenant, { title: body.title, zone: body.zone, docKind: body.doc_kind, spaceId: body.space_id ?? null })
  return NextResponse.json({ data: { id: created.id, title: created.title, zone: created.zone, doc_kind: created.docKind, classification: created.classification, state: created.state } }, { status: 201 })
})
