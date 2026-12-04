// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

export const RUN_STATUSES = ['running', 'done', 'skipped', 'limited', 'failed', 'dead_letter', 'dismissed'] as const
export type RunStatus = (typeof RUN_STATUSES)[number]

/** What a manager may decide about a run the system gave up on. */
export const TRIAGE_ACTIONS = ['retry', 'dismiss'] as const
export type TriageAction = (typeof TRIAGE_ACTIONS)[number]
/** Fixed reasons, never free text: a person can type a customer's name into a note, and no audit event here carries typed text. */
export const TRIAGE_REASON_CODES = ['fixed_upstream', 'not_needed', 'duplicate', 'other'] as const
export type TriageReasonCode = (typeof TRIAGE_REASON_CODES)[number]

/** One run of the ledger as the screen reads it. `reason` and `errorCode` are stored codes, never message text. */
export type RunView = {
  /** Null for a run written before the ledger: it is listed but cannot be triaged. */
  id: string | null
  op: string
  correlationId: string
  eventId: number | null
  day: string
  status: RunStatus
  attempts: number
  effectsDone: number
  reason: string | null
  errorCode: string | null
  appId: string | null
  appVersion: string | null
  createdAt: string
  updatedAt: string
  finishedAt: string | null
  nextAttemptAt: string | null
}

/** `outbox:<event id>` for a run an outbox event caused, `schedule:<op>:<day>` for a scheduled one. Derived, never stored (the outbox has no such column). */
export function correlationIdOf(run: { eventId: number | null; op: string; day: string }): string {
  return run.eventId !== null ? `outbox:${run.eventId}` : `schedule:${run.op}:${run.day}`
}

export type ParsedCorrelation = { kind: 'outbox'; eventId: number } | { kind: 'schedule'; op: string; day: string }

export function parseCorrelationId(value: string): ParsedCorrelation | null {
  const outbox = /^outbox:([1-9][0-9]{0,14})$/.exec(value)
  if (outbox) return { kind: 'outbox', eventId: Number(outbox[1]) }
  const schedule = /^schedule:([a-z_.]{1,60}):(\d{4}-\d{2}-\d{2})$/.exec(value)
  return schedule ? { kind: 'schedule', op: schedule[1], day: schedule[2] } : null
}
