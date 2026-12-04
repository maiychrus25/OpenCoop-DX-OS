// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { agentProfile, profileRef } from '@/domain/agent/agent-registry'
import { APP_AGENT_PATTERN, KNOWN_AGENTS } from '@/domain/agent/proposal'
import { PrismaAgentRunRepository } from '@/infrastructure/db/agent/PrismaAgentRunRepository'
import { requireAgentCaller } from '@/lib/api/internal-agent-auth'
import { withErrorHandler } from '@/lib/api/withErrorHandler'

const startRunSchema = z.object({
  agent: z.union([z.enum(KNOWN_AGENTS), z.string().regex(APP_AGENT_PATTERN)]),
  trigger: z.enum(['schedule', 'event', 'manual', 'message']),
  provider: z.string().trim().min(1).max(64).optional().nullable(),
  model: z.string().trim().min(1).max(128).optional().nullable(),
  prompt_version: z.string().trim().min(1).max(64).optional().nullable(),
  input_hash: z.string().trim().min(1).max(128).optional().nullable(),
  // Only the id of an event the agent is answering; the cooperative is always the token's.
  correlation_id: z.string().uuid().optional().nullable(),
  source_event_id: z.string().trim().min(1).max(64).optional().nullable(),
})

function profileVersionOf(agent: string): string | null {
  const profile = agentProfile(agent)
  return profile ? profileRef(profile) : null
}

async function postInternalAgentRun(request: Request) {
  const caller = await requireAgentCaller(request)
  const rawBody = await request.json().catch(() => null)
  const body = startRunSchema.parse(rawBody)

  const repo = new PrismaAgentRunRepository()
  const created = await repo.start({
    htxCode: caller.htxCode,
    agent: body.agent,
    trigger: body.trigger,
    provider: body.provider ?? null,
    model: body.model ?? null,
    promptVersion: body.prompt_version ?? null,
    inputHash: body.input_hash ?? null,
    correlationId: body.correlation_id ?? null,
    sourceEventId: body.source_event_id ?? null,
    // From the registry, never from what the agent sends.
    profileVersion: profileVersionOf(body.agent),
  })

  return NextResponse.json({ data: { id: created.id, correlation_id: created.correlationId } }, { status: 201 })
}

export const POST = withErrorHandler(postInternalAgentRun)
