// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { StoredPolicy, PolicyRule, PolicyVerdict } from '@/domain/agent/policy'
import type { DecisionChannel, Evidence, Origin, Proposal, ProposalStatus, Risk } from '../proposal'

export interface CreateProposalRecord {
  htxCode: string
  runId: string | null
  agent: string
  kind: string
  payload: Record<string, unknown>
  reasonVi: string
  evidence: Evidence
  confidence: number | null
  risk: Risk
  origin: Origin
  requestedBy: string | null
  channel?: string | null
  dedupeKey: string
  subjects: string[]
  expiresAt: Date
  /** M12: would this run on its own (recorded in either mode), and when the tick may run it (mode on only). */
  shadowAuto?: boolean
  runAt?: Date | null
  policy?: StoredPolicy | null
  requestedByName?: string | null
  requestedByRole?: Proposal['requestedByRole']
  sourceRef?: string | null
  replyChannel?: Proposal['replyChannel']
  /** `<agent>@<version>` from the registry, set by the web (never taken from the caller); agent proposals only. */
  profileVersion?: string | null
}

export interface ProposalFilter {
  statuses?: ProposalStatus[]
  kind?: string
  /** Only these kinds (`kind = ANY`); an empty list matches nothing. */
  kinds?: string[]
  /** One agent's proposals, e.g. the A1 journal review. */
  agent?: string
  /** Only what this user asked for. */
  requestedBy?: string
  /** Keep an open proposal past its expiry (the lazy `proposed` row); the requester's own list shows it as expired. */
  includeLapsed?: boolean
  limit: number
}

/** `verdicts` (with reasons) are carried only for a money action, whose audit keeps the whole judgement. */
export interface PolicyAudit {
  rules: PolicyRule[]
  digest: string
  verdicts?: PolicyVerdict[]
  /** The rule set of this evaluation, and the one the proposal was created under (null when it has none). */
  version?: string
  created_version?: string | null
}

export interface ProposalDecisionRecord {
  userId: string
  userName: string
  role: string
  channel: DecisionChannel
  note: string | null
  editedPayload: Record<string, unknown> | null
  /** M12: an auto-run acts as `autopilot:<agent>`; `enabledBy` names the manager who turned the mode on. */
  autopilot?: { actor: string; enabledBy: string }
  /** The rules and digest of the evaluation made at decision time, recorded in the audit details of the claim. */
  policy?: PolicyAudit
  /** A money request approved by its own requester under the emergency rule: the claim also records `money.emergency_self_approval`. */
  emergency?: { requesterId: string; subjectIds: string[]; amountVnd: string; limitVnd: string; reason: string }
  /** A money request approved by its own requester under the demo exception: the claim also records `money.demo_self_approval`. */
  demo?: { requesterId: string; subjectIds: string[]; amountVnd: string; reason: string }
}

/** Who acted and on what, recorded in the audit details of an execution outcome. */
export interface ExecutionAuditMeta {
  actorId?: string
  /** Replaces the `user:<actorId>` actor of an auto-run, and records who enabled the mode. */
  autopilot?: { actor: string; enabledBy: string }
  agent?: string
  kind?: string
  subjectIds?: string[]
  policy?: PolicyAudit
  /** The decision was a demo self-approval: the event also says `demo: true, data_status: 'synthetic'`. */
  demo?: boolean
}

export interface ProposalRepository {
  create(input: CreateProposalRecord): Promise<{ id: string } | null>
  /** Whether a proposal with this dedupe key was created at or after `since`, in any status. */
  createdSince(htxCode: string, dedupeKey: string, since: Date): Promise<boolean>
  list(htxCode: string, filter: ProposalFilter): Promise<Proposal[]>
  findById(htxCode: string, id: string): Promise<Proposal | null>
  claim(htxCode: string, id: string, decision: ProposalDecisionRecord): Promise<Proposal | null>
  markRejected(htxCode: string, id: string, decision: ProposalDecisionRecord): Promise<Proposal | null>
  markStale(
    htxCode: string,
    id: string,
    meta?: Pick<ExecutionAuditMeta, 'actorId' | 'autopilot'> & { reasonVi?: string }
  ): Promise<boolean>
  markExpired(htxCode: string, id: string, meta?: Pick<ExecutionAuditMeta, 'actorId' | 'autopilot'>): Promise<boolean>
  /** Records an approved proposal as executed. False when no row of this cooperative was still `approved` (nothing written, no audit event). */
  markExecuted(htxCode: string, id: string, result: Record<string, unknown>, meta?: ExecutionAuditMeta): Promise<boolean>
  /** Records an approved proposal as failed, with the error category. False when no row of this cooperative was still `approved`. */
  markFailed(htxCode: string, id: string, error: string, meta: ExecutionAuditMeta | undefined, category: ExecutionErrorCategory): Promise<boolean>
  /** The action ran but `markExecuted` could not be written: keeps the result and marks the row `bookkeeping_pending` (no audit event). A later read settles it as executed. */
  markBookkeepingPending(htxCode: string, id: string, result: Record<string, unknown>): Promise<boolean>
}

/** The `error_category` a failed execution is written with (the columns S2 created). */
export type ExecutionErrorCategory = 'execution_domain_error' | 'bookkeeping_or_infra_error'
