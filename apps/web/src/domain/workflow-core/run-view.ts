// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { EVENT_OPS, SCHEDULED_OPS } from '@/domain/workflow-core/ops'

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

/** True for a calendar day that exists: the pattern alone lets 2026-02-30 through, and Postgres would answer it with a database error. */
export function isRealDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const time = Date.parse(`${value}T00:00:00Z`) // NaN for month 13 or day 45; a day past the month's end rolls over and so fails the round trip
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value
}

/** The subject each scheduled op writes (`WorkflowCoreService.run`). */
const SCHEDULE_SUBJECTS: Record<string, string> = { 'care.daily_digest': 'digest', 'care.demand_signals': 'demand' }
const EVENT_SUBJECT_RE = /^event:([1-9][0-9]{0,14})$/

/** The outbox event a run answers: the stored id, or (a row written before the ledger has none) the id in its `event:<n>` subject. */
export function eventIdOf(run: { eventId: number | null; subject: string }): number | null {
  if (run.eventId !== null) return run.eventId
  const m = EVENT_SUBJECT_RE.exec(run.subject)
  return m ? Number(m[1]) : null
}

/**
 * `outbox:<event id>` for a run an outbox event caused, `schedule:<op>:<day>` for a scheduled one. Derived, never stored (the outbox has no such
 * column). An event op whose event cannot be told (an old row with an odd subject) gets `run:<op>:<day>:<subject>`, which matches only itself,
 * never the key day of the event ops that is shared by every old run. The same holds for a scheduled op whose old row has another subject.
 */
export function correlationIdOf(run: { eventId: number | null; op: string; day: string; subject: string }): string {
  const eventId = eventIdOf(run)
  if (eventId !== null) return `outbox:${eventId}`
  // A scheduled run has the one subject its op uses; an old row with any other subject would share the `schedule:` id with the real run, so it gets the row form too.
  const scheduled = (SCHEDULED_OPS as readonly string[]).includes(run.op) && run.subject === SCHEDULE_SUBJECTS[run.op]
  return scheduled ? `schedule:${run.op}:${run.day}` : `run:${run.op}:${run.day}:${run.subject}`
}

export type ParsedCorrelation =
  | { kind: 'outbox'; eventId: number }
  | { kind: 'schedule'; op: string; day: string }
  | { kind: 'row'; op: string; day: string; subject: string }

export function parseCorrelationId(value: string): ParsedCorrelation | null {
  const outbox = /^outbox:([1-9][0-9]{0,14})$/.exec(value)
  if (outbox) return { kind: 'outbox', eventId: Number(outbox[1]) }
  const schedule = /^schedule:([a-z_.]{1,60}):(\d{4}-\d{2}-\d{2})$/.exec(value)
  if (schedule) return (SCHEDULED_OPS as readonly string[]).includes(schedule[1]) && isRealDay(schedule[2]) ? { kind: 'schedule', op: schedule[1], day: schedule[2] } : null
  const row = /^run:([a-z_.]{1,60}):(\d{4}-\d{2}-\d{2}):(.{1,200})$/.exec(value)
  return row && ([...EVENT_OPS, ...SCHEDULED_OPS] as readonly string[]).includes(row[1]) && isRealDay(row[2]) ? { kind: 'row', op: row[1], day: row[2], subject: row[3] } : null
}
