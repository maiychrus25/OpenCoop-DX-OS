// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/auth'
import { canSeeKind, ensureAppActions, getAction, isApproverRole, isHiddenFrom } from '@/application/agent/action-catalog'
import { loadJournalSubjects } from '@/application/agent/journal-subjects'
import { proposalItem } from '@/application/agent/proposal-item'
import { derivedRequestStatus, isMoneyRequest } from '@/application/agent/money-request-status'
import { isMoneyRequestWritten } from '@/infrastructure/db/agent/PrismaMoneyRequestReader'
import { touchManagerActivity } from '@/application/agent/autopilot/manager-activity'
import { NotFoundError } from '@/domain/errors'
import { PrismaProposalRepository } from '@/infrastructure/db/agent/PrismaProposalRepository'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'

const proposalIdSchema = z.string().uuid()

async function getAgentProposal(_request: Request, context: unknown) {
  const session = await auth()
  if (!session?.user) {
    return NextResponse.json({ error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } }, { status: 401 })
  }
  const tenant = await requireTenant()
  if (!isApproverRole(tenant.role)) {
    return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'Forbidden' } }, { status: 403 })
  }
  await touchManagerActivity(tenant.htxCode, tenant.role)

  const { params } = context as { params: Promise<{ id: string }> | { id: string } }
  const { id } = await params
  if (!proposalIdSchema.safeParse(id).success) {
    return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'Mã đề xuất không hợp lệ' } }, { status: 400 })
  }

  // Scoped by cooperative: another cooperative's id is a plain 404.
  const proposal = await new PrismaProposalRepository().findById(tenant.htxCode, id)
  if (!proposal || isHiddenFrom(proposal.kind, proposal.requestedBy, tenant.userId)) throw new NotFoundError('Không tìm thấy đề xuất')

  await ensureAppActions(proposal.kind)
  // The sender of a money request may read it (read only) even when their role does not decide that kind.
  const own = isMoneyRequest(proposal.kind) && proposal.requestedBy === tenant.userId
  if (!own && !canSeeKind(getAction(proposal.kind, tenant.htxCode), tenant.role)) throw new NotFoundError('Không tìm thấy đề xuất')
  const labels = await loadJournalSubjects([proposal], tenant.htxProfileId)
  const item = proposalItem(proposal, tenant, labels)
  if (!isMoneyRequest(proposal.kind)) return NextResponse.json({ data: item })
  return NextResponse.json({ data: { ...item, status: await derivedRequestStatus(proposal, new Date(), isMoneyRequestWritten) } })
}

export const GET = withErrorHandler(getAgentProposal)
