// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { getAction, humanRequestKinds } from '@/application/agent/action-catalog'
import { derivedRequestStatus } from '@/application/agent/money-request-status'
import { isMoneyRequestWritten } from '@/infrastructure/db/agent/PrismaMoneyRequestReader'
import { PrismaProposalRepository } from '@/infrastructure/db/agent/PrismaProposalRepository'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'

/** The money requests the signed-in person sent, newest first, with the status shown to them (expired and done are derived). */
async function getMyRequests() {
  const tenant = await requireTenant()
  const proposals = await new PrismaProposalRepository().list(tenant.htxCode, {
    requestedBy: tenant.userId,
    kinds: humanRequestKinds(),
    includeLapsed: true,
    limit: 100,
  })
  const now = new Date()
  const data = await Promise.all(
    proposals.map(async (p) => ({
      id: p.id,
      kind: p.kind,
      title_vi: getAction(p.kind)?.titleVi ?? p.kind,
      preview: getAction(p.kind)?.preview(p.payload, undefined, p.evidence) ?? [],
      status: await derivedRequestStatus(p, now, isMoneyRequestWritten),
      created_at: p.createdAt.toISOString(),
      expires_at: p.expiresAt.toISOString(),
      decided_by_name: p.decidedByName,
      decided_at: p.decidedAt ? p.decidedAt.toISOString() : null,
      decision_note: p.decisionNote,
    }))
  )
  return NextResponse.json({ data })
}

export const GET = withErrorHandler(getMyRequests)
