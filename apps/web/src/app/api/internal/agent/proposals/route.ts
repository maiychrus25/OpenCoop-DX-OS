// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { CreateProposalUseCase } from '@/application/agent/CreateProposalUseCase'
import { assertRunOfAgent } from '@/application/agent/assert-run-of-agent'
import { APP_AGENT_PATTERN, KNOWN_AGENTS } from '@/domain/agent/proposal'
import { ValidationError } from '@/domain/errors'
import { PrismaAgentRunRepository } from '@/infrastructure/db/agent/PrismaAgentRunRepository'
import { PrismaAutopilotRepository } from '@/infrastructure/db/agent/PrismaAutopilotRepository'
import { PrismaProposalRepository } from '@/infrastructure/db/agent/PrismaProposalRepository'
import { notifyProposalCreated } from '@/application/telegram/telegram-services'
import { requireAgentCaller } from '@/lib/api/internal-agent-auth'
import { withErrorHandler } from '@/lib/api/withErrorHandler'

// Evidence rows of up to 50 journal entries with their activities stay far below this.
const MAX_PROPOSAL_BYTES = 256 * 1024

const createProposalSchema = z.object({
  // Required: every agent proposal belongs to a run of the same agent in the same cooperative.
  run_id: z.string().uuid(),
  // `app:<id>` is a mini-app's own suggestion loop (M9).
  agent: z.union([z.enum(KNOWN_AGENTS), z.string().regex(APP_AGENT_PATTERN)]),
  kind: z.string().trim().min(1).max(128),
  payload: z.record(z.unknown()),
  reason_vi: z.string().trim().min(1).max(1000),
  evidence: z.object({
    rows: z.array(
      z.object({
        table: z.string().min(1),
        id: z.string().min(1),
        sha256: z.string().min(1),
        values: z.record(z.unknown()).optional(),
      })
    ),
    sha256: z.string().min(1),
  }),
  confidence: z.number().min(0).max(1).optional().nullable(),
})

async function postInternalAgentProposal(request: Request) {
  const caller = await requireAgentCaller(request)
  const raw = await request.text()
  if (Buffer.byteLength(raw) > MAX_PROPOSAL_BYTES) {
    throw new ValidationError('PAYLOAD_TOO_LARGE')
  }
  let rawBody: unknown = null
  try {
    rawBody = JSON.parse(raw)
  } catch {
    // Left as null: the schema below rejects it with a validation error.
  }
  const body = createProposalSchema.parse(rawBody)

  const runs = new PrismaAgentRunRepository()
  await assertRunOfAgent((htxCode, runId, agent) => runs.existsForHtx(htxCode, runId, agent), caller.htxCode, body.run_id, body.agent)

  const useCase = new CreateProposalUseCase(new PrismaProposalRepository(), undefined, new PrismaAutopilotRepository())
  const created = await useCase.execute({
    htxCode: caller.htxCode,
    runId: body.run_id,
    agent: body.agent,
    kind: body.kind,
    payload: body.payload,
    reasonVi: body.reason_vi,
    evidence: body.evidence,
    confidence: body.confidence ?? null,
    origin: 'agent',
  })

  if (!created) {
    return NextResponse.json({ data: { id: null, deduped: true } }, { status: 200 })
  }

  await notifyProposalCreated(caller.htxCode, created.id)
  return NextResponse.json({ data: { id: created.id, deduped: false } }, { status: 201 })
}

export const POST = withErrorHandler(postInternalAgentProposal)
