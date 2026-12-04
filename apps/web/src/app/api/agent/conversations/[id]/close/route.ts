// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { conversationService } from '@/application/care/care-services'
import { sessionView } from '@/application/care/conversation-view'
import { requireCareStaff, sessionIdOf } from '@/lib/api/care-staff'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { isCareTicketsEnabled } from '@/lib/flags/care-tickets'

// The proof is read only with care tickets on; its length (10 to 500) is judged by the service, so a short one is 422 and an absurd one is 400.
const bodySchema = z.object({ resolution_proof_vi: z.string().max(5000).optional() }).strict()

async function post(request: Request, context: unknown) {
  const tenant = await requireCareStaff()
  const sessionId = await sessionIdOf(context)
  const actor = { id: tenant.userId, role: tenant.role }
  const options = isCareTicketsEnabled() ? [{ resolutionProofVi: bodySchema.parse(await request.json().catch(() => ({}))).resolution_proof_vi }] : []
  const session = await conversationService().close(tenant.htxCode, sessionId, actor, ...options)
  return NextResponse.json({ data: sessionView(session, tenant.userId) })
}

export const POST = withErrorHandler(post)
