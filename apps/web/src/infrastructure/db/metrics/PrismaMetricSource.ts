// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { Prisma } from '@prisma/client'
import { prisma } from '@/infrastructure/db/prisma.client'
import type { MetricSource } from '@/domain/metrics/ports/MetricSource'
import { PrismaBoardSource } from '@/infrastructure/db/board/PrismaBoardSource'
import { collectSlips } from '@/infrastructure/db/ledger/PrismaSettlementRepository'
import { dayString } from '@/infrastructure/db/ledger/views'

const ZERO = BigInt(0)

export const SNAPSHOT_OPTIONS = { isolationLevel: 'RepeatableRead', timeout: 30_000 } as const

/** The statements of one reading see one snapshot: a closing that commits in between is not counted twice. */
const snapshot = <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) => prisma.$transaction(work, SNAPSHOT_OPTIONS)

/**
 * Reads only. The figures the director board already shows come from the board's own queries and the open slips from the
 * settlement's own `collectSlips` (without the row lock), so a number here is the number there, not a copy of its SQL.
 */
export class PrismaMetricSource implements MetricSource {
  private readonly board = new PrismaBoardSource()

  async leafBetween(htxProfileId: string, from: Date, to: Date) {
    const leaf = await this.board.leafBetween(htxProfileId, from, to)
    // A sum of tickets of one decimal each: the double is exact to one decimal, `toFixed` only spells it.
    return { net_kg: leaf.net_kg.toFixed(1), amount_vnd: leaf.amount_vnd, tickets: leaf.tickets }
  }

  ticketCounts(htxProfileId: string, from: Date, to: Date) {
    const where = { htx_profile_id: htxProfileId, weighed_at: { gte: from, lt: to } }
    return snapshot(async (tx) => {
      const total = await tx.freshLeafTicket.count({ where })
      const voided = await tx.freshLeafTicket.count({ where: { ...where, status: 'VOIDED' } })
      return { voided, total }
    })
  }

  async closedUnpaidVnd(htxProfileId: string) {
    return (await this.board.payable(htxProfileId)).unpaid_lines_vnd
  }

  openPayableInputs(htxProfileId: string, throughDay: string) {
    return snapshot(async (tx) => {
      // Twin of `PrismaBoardSource.payable()` (the same where): the two must change together. Here on the snapshot's client so both halves of the total agree.
      const lines = await tx.memberSettlement.aggregate({ where: { paid_at: null, payable_vnd: { gt: ZERO }, period: { htx_profile_id: htxProfileId, status: 'CLOSED' } }, _sum: { payable_vnd: true } })
      // `collectSlips` is exported for this (the repository's `preview()` runs on the global client, outside the snapshot).
      const slips = await collectSlips(tx, htxProfileId, throughDay, false)
      return {
        closedUnpaidVnd: lines._sum.payable_vnd ?? ZERO,
        households: slips.map((h) => ({ leafVnd: h.leaf_vnd, advancesVnd: h.advances_vnd, outstandingVnd: h.outstanding_vnd })),
      }
    })
  }

  periodLines(htxProfileId: string, code: string) {
    return snapshot(async (tx) => {
      const period = await tx.settlementPeriod.findFirst({ where: { htx_profile_id: htxProfileId, code }, select: { id: true, status: true, date_from: true, date_to: true } })
      if (!period) return null
      const all = await tx.memberSettlement.aggregate({ where: { period_id: period.id }, _sum: { payable_vnd: true } })
      const paid = await tx.memberSettlement.aggregate({ where: { period_id: period.id, paid_at: { not: null } }, _sum: { payable_vnd: true } })
      return { status: period.status, date_from: dayString(period.date_from), date_to: dayString(period.date_to), total_vnd: all._sum.payable_vnd ?? ZERO, paid_vnd: paid._sum.payable_vnd ?? ZERO }
    })
  }
}
