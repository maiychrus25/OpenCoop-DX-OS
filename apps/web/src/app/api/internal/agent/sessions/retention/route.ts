// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { ChatSessionService } from '@/application/agent/session/ChatSessionService'
import { PostgresCareRequestRepository } from '@/infrastructure/db/agent/PostgresCareRequestRepository'
import { PostgresChatSessionRepository } from '@/infrastructure/db/agent/PostgresChatSessionRepository'
import { heldHtxCodes } from '@/infrastructure/db/governance/held-cooperatives'
import { requireAgentCaller } from '@/lib/api/internal-agent-auth'
import { isDataLifecycleEnabled } from '@/lib/flags/data-lifecycle'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { logger } from '@/lib/logger'

const CARE_REQUEST_RETENTION_DAYS = 7

/** The daily retention of the agent: raw chat messages of this cooperative older than 90 days are deleted; summaries stay. */
async function postSessionRetention(request: Request) {
  const caller = await requireAgentCaller(request)
  // Data lifecycle on: a cooperative under a whole-cooperative legal hold is skipped by both purges; a hold we cannot read skips the run.
  const lifecycle = isDataLifecycleEnabled()
  let skipped = 0
  if (lifecycle) {
    try {
      skipped = (await heldHtxCodes(undefined, [caller.htxCode])).size
    } catch (err) {
      logger.error('Retention skipped: the legal hold lookup failed', { err })
      return NextResponse.json({ data: { deleted: 0, care_requests_deleted: 0, held_cooperatives_skipped: 0, hold_check_failed: true } })
    }
    if (skipped > 0) return NextResponse.json({ data: { deleted: 0, care_requests_deleted: 0, held_cooperatives_skipped: skipped } })
  }
  const deleted = await new ChatSessionService(new PostgresChatSessionRepository()).purgeExpired(caller.htxCode, new Date())
  // Finished care requests keep the grounding JSON of their moment: 7 days is enough to look at a handoff, then they go.
  const careRequestsDeleted = await new PostgresCareRequestRepository().deleteFinishedBefore(caller.htxCode, new Date(Date.now() - CARE_REQUEST_RETENTION_DAYS * 86_400_000))
  return NextResponse.json({ data: { deleted, care_requests_deleted: careRequestsDeleted, ...(lifecycle ? { held_cooperatives_skipped: 0 } : {}) } })
}

export const POST = withErrorHandler(postSessionRetention)
