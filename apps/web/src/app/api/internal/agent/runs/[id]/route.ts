// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { alertBudgetThresholds } from '@/application/agent/agent-budget'
import { AGENT_ERROR_CATEGORIES } from '@/domain/agent/ports/AgentRunRepository'
import { NotFoundError, ValidationError } from '@/domain/errors'
import { PrismaAgentRunRepository } from '@/infrastructure/db/agent/PrismaAgentRunRepository'
import { requireAgentCaller } from '@/lib/api/internal-agent-auth'
import { withErrorHandler } from '@/lib/api/withErrorHandler'

const runIdSchema = z.string().uuid()

const finishRunSchema = z.object({
  status: z.enum(['ok', 'failed', 'skipped']),
  provider: z.string().trim().min(1).max(64).optional().nullable(),
  model: z.string().trim().min(1).max(128).optional().nullable(),
  tokens_in: z.number().int().nonnegative().optional().nullable(),
  tokens_out: z.number().int().nonnegative().optional().nullable(),
  cost_estimate_usd: z.number().nonnegative().optional().nullable(),
  /** Kept for runs sent before cost_estimate_usd existed. */
  cost_estimate: z.number().nonnegative().optional().nullable(),
  external_calls: z.number().int().nonnegative().optional().nullable(),
  error: z.string().max(2000).optional().nullable(),
  error_category: z.enum(AGENT_ERROR_CATEGORIES).optional().nullable(),
})

async function patchInternalAgentRun(request: Request, context: unknown) {
  const caller = await requireAgentCaller(request)

  const { params } = context as { params: Promise<{ id: string }> | { id: string } }
  const { id } = await params
  if (!runIdSchema.safeParse(id).success) {
    throw new ValidationError('Invalid run id')
  }

  const rawBody = await request.json().catch(() => null)
  const body = finishRunSchema.parse(rawBody)

  const repo = new PrismaAgentRunRepository()
  const costEstimate = body.cost_estimate_usd ?? body.cost_estimate ?? null
  const result = await repo.finish(caller.htxCode, id, {
    status: body.status,
    provider: body.provider ?? null,
    model: body.model ?? null,
    tokensIn: body.tokens_in ?? null,
    tokensOut: body.tokens_out ?? null,
    costEstimate,
    externalCalls: body.external_calls ?? null,
    error: body.error ?? null,
    errorCategory: body.error_category ?? null,
  })

  if (result === 'not_found') {
    throw new NotFoundError('Agent run not found')
  }
  if (result === 'already_finished') {
    // A repeat changes nothing: no audit event, no alert; the answer carries the stored status.
    const stored = await repo.statusOf(caller.htxCode, id)
    return NextResponse.json({ data: { id, status: stored, idempotent: true } }, { status: 200 })
  }

  if (costEstimate && costEstimate > 0) {
    await alertBudgetThresholds(caller.htxCode)
  }

  return NextResponse.json({ data: { id, status: body.status } }, { status: 200 })
}

export const PATCH = withErrorHandler(patchInternalAgentRun)
