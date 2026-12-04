// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { SettleInput } from '@/domain/ledger/settlement'

/** Raw figures of the metric registry. Read only, one HTX per call; there is no method that writes. */
export interface MetricSource {
  /** VALID tickets weighed in [from, to): kg to one decimal, as the board reads them. */
  leafBetween(htxProfileId: string, from: Date, to: Date): Promise<{ net_kg: string; amount_vnd: bigint; tickets: number }>
  /** Tickets of any status weighed in [from, to), and how many are VOIDED. */
  ticketCounts(htxProfileId: string, from: Date, to: Date): Promise<{ voided: number; total: number }>
  /** Payables above zero of CLOSED periods not paid yet. */
  closedUnpaidVnd(htxProfileId: string): Promise<bigint>
  /**
   * What `payable.open_total_vnd` needs, read in one consistent snapshot: the closed unpaid lines, and one entry per household
   * with an open ticket or advance up to the end of the Vietnam day `throughDay`, as a closing would settle it.
   */
  openPayableInputs(htxProfileId: string, throughDay: string): Promise<{ closedUnpaidVnd: bigint; households: SettleInput[] }>
  /** The period `code` of this HTX with its days (`YYYY-MM-DD`) and the sum of its lines; null when the HTX has no such period. */
  periodLines(htxProfileId: string, code: string): Promise<{ period_id: string; status: 'DRAFT' | 'CLOSED'; date_from: string; date_to: string; total_vnd: bigint; paid_vnd: bigint } | null>
  /**
   * What the two closing metrics need, read in one snapshot: the period and, per line, whether (b) a VOIDED ticket of the household was
   * weighed in the period's days (from the earlier of the first day and the line's first ticket) and (c) an ADJUSTMENT was written
   * after the closing and before the next period's closing (no bound when there is none), as WP24-01 defines them.
   */
  periodFacts(htxProfileId: string, code: string): Promise<PeriodFacts | null>
  /** The periods of this HTX whose last day is in [from, to] (`YYYY-MM-DD`), oldest first. */
  periodsEnding(htxProfileId: string, from: string, to: string): Promise<PeriodClosing[]>
  /** The CLOSED periods of this HTX closed at or after `since`, oldest first: the ones whose settlement figures may still change (a line paid). */
  periodsClosedSince(htxProfileId: string, since: Date): Promise<PeriodClosing[]>
  /** Whether any agent of this cooperative is switched on: with none, the approval rate does not apply (`na`). */
  agentEnabled(htxProfileId: string): Promise<boolean>
  /** Proposals a person decided in [from, to) (the end is not included), and how many of them were not rejected; autopilot and the human-request kinds are not counted. */
  humanDecisions(htxProfileId: string, from: Date, to: Date): Promise<{ decided: number; approved: number }>
  /** Same set as `humanDecisions` and only proposals the agent made (the agent origin): what a person asked for is never an AI proposal. */
  agentDecisions(htxProfileId: string, from: Date, to: Date): Promise<{ decided: number; approved: number }>
  /** Agent proposals that reached execution in [from, to): `run` counts every one that ran, failed, went stale, expired or is waiting for its bookkeeping; `ok` only `executed_ok`. */
  agentExecutions(htxProfileId: string, from: Date, to: Date): Promise<{ run: number; ok: number }>
  /**
   * Runs finished in [from, to) of the cooperative (`scope` is `htx` or `agent:<name>`): the cost the runs reported as decimal text
   * (unknown runs add nothing), how many runs have an unknown cost, and how many executed agent proposals carry `verified_achieved` (the A10 agent's own before/after comparison), counted by the time of the latest verdict of a linked improvement in [from, to), not by the time of execution.
   */
  agentCostAndOutcomes(htxProfileId: string, scope: string, from: Date, to: Date): Promise<{ costUsd: string; unknownCostRuns: number; achieved: number }>
}

export interface PeriodClosing {
  code: string
  date_to: string
  status: 'DRAFT' | 'CLOSED'
  closed_at: Date | null
}

export interface PeriodFacts {
  status: 'DRAFT' | 'CLOSED'
  closed_at: Date | null
  /** Whether a later period of the cooperative is closed: until then an ADJUSTMENT after this closing still counts against condition (c). */
  next_period_closed: boolean
  lines: { leaf_net_kg: string; payable_vnd: bigint; paid_at: Date | null; voided_in_window: boolean; adjusted_after_close: boolean }[]
}
