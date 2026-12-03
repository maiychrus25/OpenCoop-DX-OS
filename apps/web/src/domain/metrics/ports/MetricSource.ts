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
  periodLines(htxProfileId: string, code: string): Promise<{ status: 'DRAFT' | 'CLOSED'; date_from: string; date_to: string; total_vnd: bigint; paid_vnd: bigint } | null>
}
