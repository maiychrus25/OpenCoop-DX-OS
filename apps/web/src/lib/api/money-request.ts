// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { CreateMoneyRequestUseCase, type MoneyRequestKind } from '@/application/agent/CreateMoneyRequestUseCase'
import { PrismaProposalRepository } from '@/infrastructure/db/agent/PrismaProposalRepository'
import { notifyProposalCreated } from '@/application/telegram/telegram-services'
import type { Tenant } from './tenant'

/**
 * What a money route answers while the two-person rule is on: the request is stored and nothing is written (202).
 * The caller has already checked role, body and the row's cooperative.
 */
export async function answerWithMoneyRequest(tenant: Tenant, kind: MoneyRequestKind, payload: Record<string, unknown>): Promise<NextResponse> {
  const { proposalId, created } = await new CreateMoneyRequestUseCase(new PrismaProposalRepository()).execute({
    tenant,
    userName: tenant.userName ?? tenant.userId,
    kind,
    payload,
  })
  // The approvers' Telegram card only for a new request; a repeated click returns the open one and tells nobody again.
  if (created) await notifyProposalCreated(tenant.htxCode, proposalId)
  return NextResponse.json({ pending: true, proposal_id: proposalId }, { status: 202 })
}
