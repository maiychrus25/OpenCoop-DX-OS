// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

/** The fixed core operations an n8n workflow of a plugin may call; the list is also the enum of `workflows[].ops` in manifest.schema.json. */
export const WORKFLOW_CORE_OPS = ['care.nudge_staff', 'care.feedback_request', 'care.handoff_notify', 'care.daily_digest', 'care.demand_signals'] as const
export type WorkflowCoreOp = (typeof WORKFLOW_CORE_OPS)[number]

export function isWorkflowCoreOp(value: string): value is WorkflowCoreOp {
  return (WORKFLOW_CORE_OPS as readonly string[]).includes(value)
}

/** The two operations a schedule may start without a cooperative in the body: they run for every cooperative with care on. */
export const SCHEDULED_OPS: readonly WorkflowCoreOp[] = ['care.daily_digest', 'care.demand_signals']

/** The marker `care.feedback_request` leaves for a session it asked; kept in the same table as the runs. */
export const FEEDBACK_ASKED_OP = 'care.feedback_asked'

/** The ops that react to one outbox event: they must name an event that exists, and they run once per event. */
export const EVENT_OPS: readonly WorkflowCoreOp[] = ['care.nudge_staff', 'care.handoff_notify', 'care.feedback_request']

/** A row of `core.outbox` as the dispatcher sent it to n8n. */
export interface OutboxEventFacts {
  topic: string
  htxCode: string | null
  subject: string | null
  payload: Record<string, unknown>
}

/** One run of an operation: at most one per key, which is what makes a redelivered event harmless. `day` is the Vietnam calendar day. */
export interface WorkflowRunKey {
  op: string
  htxCode: string
  subject: string
  day: string
}

/** A lease that is not renewed: a run that sends nothing for this long is taken over by the next delivery. */
export const RUN_LEASE_SECONDS = 300
/** Failures (not claims: skips and limits do not count) before a run is a dead letter. 12 equals the outbox dispatcher's transient tries (`platform/outbox`, `classify.go`), which redeliver only to a `responseNode` workflow; n8n `onReceived` workflows are not redelivered at all. */
export const MAX_RUN_ATTEMPTS = 12
/** What a claim hands back: this attempt's number (the fence) and how many notification steps an earlier attempt already sent. */
export interface RunClaim {
  attempt: number
  effectsDone: number
}
/** What the ledger records about who asked: the outbox event id (null for a schedule) and the app. */
export interface RunMeta {
  eventId: number | null
  appId: string
}
/** A run the sweeper may take again: its key, and what the claim needs to record. */
export interface DueRun extends WorkflowRunKey {
  eventId: number | null
  appId: string | null
}
export type RunOutcome = { status: 'done' } | { status: 'skipped' | 'limited'; reason: string }

export interface CareSessionFacts {
  id: string
  status: 'open' | 'handed_off' | 'closed'
  channel: 'telegram' | 'zalo' | 'web'
  externalUserId: string
  assignedTo: string | null
  lastMessageAt: Date
  /** Who wrote the last message; a session is waiting for staff while it is the customer. */
  lastRole: 'user' | 'assistant' | 'staff' | null
}

export interface DayDigest {
  sessions: number
  waiting: number
  /** At most five short lines taken from `summary_parts` of the sessions with news today. */
  lines: string[]
}

export interface DemandSignals {
  products: { name: string; count: number }[]
  intents: { name: string; count: number }[]
}

export interface WorkflowCoreStore {
  /**
   * Takes the run: a new row, or a skipped, limited, failed or lease-expired one (attempt + 1). Null when the run is done, dead, dismissed,
   * or held by a live lease: the caller answers `duplicate`.
   */
  claim(key: WorkflowRunKey, meta: RunMeta, leaseSeconds?: number): Promise<RunClaim | null>
  /** Records that notification steps `0..effectsDone-1` are sent. Fenced: false when another attempt owns the run now. */
  markEffect(key: WorkflowRunKey, attempt: number, effectsDone: number): Promise<boolean>
  /** Ends the attempt as done, skipped or limited. Fenced: false when another attempt owns the run now. */
  finish(key: WorkflowRunKey, attempt: number, outcome: RunOutcome): Promise<boolean>
  /** Ends the attempt with an error: `failed` (retry later) or `dead_letter` at the `MAX_RUN_ATTEMPTS`th failure. */
  fail(key: WorkflowRunKey, attempt: number, errorCode: string): Promise<'failed' | 'dead_letter' | 'fenced'>
  /** The old run-once marker (`care.feedback_asked`): true when this call made it. It has no lease and no attempts. */
  claimMarker(key: WorkflowRunKey): Promise<boolean>
  /**
   * Runs of one cooperative the sweeper may take: `failed` or `limited` past `next_attempt_at`, and `running` past the lease. Never a dead
   * letter, a dismissed run, a run that is done, or a `care.feedback_asked` marker. At most 50, oldest due first.
   */
  dueRuns(htxCode: string, limit: number): Promise<DueRun[]>
  /** Frees a marker taken by `claimMarker`. */
  release(key: WorkflowRunKey): Promise<void>
  /** Cooperatives whose `customer_care` switch is on. */
  careHtxCodes(): Promise<string[]>
  /** A customer session of this cooperative (sales or cs), or null. */
  careSession(htxCode: string, sessionId: string): Promise<CareSessionFacts | null>
  /** The `core.outbox` row with this id, or null. */
  findEvent(eventId: number): Promise<OutboxEventFacts | null>
  /** True when any session of this customer (channel and external id) in this cooperative has `care_opt_out`. */
  customerOptedOut(htxCode: string, channel: string, externalUserId: string): Promise<boolean>
  /** True when `care.feedback_request` has already asked this session (on any day). */
  wasAsked(htxCode: string, sessionId: string): Promise<boolean>
  /** The cooperative's name, or null when it has none. */
  htxName(htxCode: string): Promise<string | null>
  /** The roles the person holds in this cooperative (`htx_memberships`); empty when unknown. */
  memberRoles(htxCode: string, userId: string): Promise<string[]>
  dayDigest(htxCode: string, since: Date): Promise<DayDigest>
  /** The window is `[since, until)`; `until` defaults to now. */
  demandSignals(htxCode: string, since: Date, until?: Date): Promise<DemandSignals>
}
