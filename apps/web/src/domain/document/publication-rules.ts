// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { isPublishableLevel } from '@/domain/document/effective-level'
import type { DocumentLevel } from '@/domain/document/document-classification'
import type { VersionRecord } from '@/domain/document/document-lifecycle'

export type PublicationAction = 'PUBLISH' | 'WITHDRAW'
export type PublicationDecision = 'apply' | 'replay' | 'stale' | 'key_reused'

/**
 * Design 4.5 step 2: the idempotency key is looked up before the precondition, so a replay of a publish that already succeeded
 * (and carries the old `expected_current_version_id`) gets the stored result and not a 409. Same key and another request hash is a
 * different request under a used key.
 */
export function decidePublication(input: {
  existing: { requestHash: string } | null
  requestHash: string
  expectedCurrentVersionId: string | null
  actualCurrentVersionId: string | null
}): PublicationDecision {
  if (input.existing) return input.existing.requestHash === input.requestHash ? 'replay' : 'key_reused'
  return input.expectedCurrentVersionId === input.actualCurrentVersionId ? 'apply' : 'stale'
}

type Reviewable = Pick<VersionRecord, 'reviewState' | 'createdById' | 'sha256'>

/** Only the author sends a draft to review, and only once the server has hashed the object. */
export function submitProblem(version: Reviewable, actorId: string): 'NOT_AUTHOR' | 'NOT_DRAFT' | 'NOT_COMPLETED' | null {
  if (version.createdById !== actorId) return 'NOT_AUTHOR'
  if (version.reviewState !== 'DRAFT') return 'NOT_DRAFT' // a rejected version stays rejected: the author uploads a new one
  return version.sha256 ? null : 'NOT_COMPLETED'
}

/** No self-approval (PO principle 4): whoever created the version never reviews it, also when there is one manager only. */
export function reviewProblem(version: Reviewable, reviewerId: string): 'NOT_SUBMITTED' | 'SELF_REVIEW' | null {
  if (version.reviewState !== 'SUBMITTED') return 'NOT_SUBMITTED'
  return version.createdById === reviewerId ? 'SELF_REVIEW' : null
}

/** Publishing asks the same of the person: the author of a version never publishes it. A SECRET document is never published. */
export function publishProblem(version: Reviewable, actorId: string, level: DocumentLevel): 'NOT_APPROVED' | 'SELF_PUBLISH' | 'NOT_PUBLISHABLE' | null {
  if (version.reviewState !== 'APPROVED') return 'NOT_APPROVED'
  if (version.createdById === actorId) return 'SELF_PUBLISH'
  return isPublishableLevel(level) ? null : 'NOT_PUBLISHABLE'
}
