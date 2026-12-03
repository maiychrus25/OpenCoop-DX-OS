// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { prisma } from '@/infrastructure/db/prisma.client'
import type { MetricSource } from '@/domain/metrics/ports/MetricSource'
import { PrismaBoardSource } from '@/infrastructure/db/board/PrismaBoardSource'
import { collectSlips } from '@/infrastructure/db/ledger/PrismaSettlementRepository'
import { dayString } from '@/infrastructure/db/ledger/views'

const ZERO = BigInt(0)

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

  async ticketCounts(htxProfileId: string, from: Date, to: Date) {
    const where = { htx_profile_id: htxProfileId, weighed_at: { gte: from, lt: to } }
    const [total, voided] = await Promise.all([
      prisma.freshLeafTicket.count({ where }),
      prisma.freshLeafTicket.count({ where: { ...where, status: 'VOIDED' } }),
    ])
    return { voided, total }
  }

  async closedUnpaidVnd(htxProfileId: string) {
    return (await this.board.payable(htxProfileId)).unpaid_lines_vnd
  }

  async openHouseholds(htxProfileId: string, throughDay: string) {
    const slips = await collectSlips(prisma, htxProfileId, throughDay, false)
    return slips.map((h) => ({ leafVnd: h.leaf_vnd, advancesVnd: h.advances_vnd, outstandingVnd: h.outstanding_vnd }))
  }

  async periodLines(htxProfileId: string, code: string) {
    const period = await prisma.settlementPeriod.findFirst({ where: { htx_profile_id: htxProfileId, code }, select: { id: true, status: true, date_from: true, date_to: true } })
    if (!period) return null
    const [all, paid] = await Promise.all([
      prisma.memberSettlement.aggregate({ where: { period_id: period.id }, _sum: { payable_vnd: true } }),
      prisma.memberSettlement.aggregate({ where: { period_id: period.id, paid_at: { not: null } }, _sum: { payable_vnd: true } }),
    ])
    return { status: period.status, date_from: dayString(period.date_from), date_to: dayString(period.date_to), total_vnd: all._sum.payable_vnd ?? ZERO, paid_vnd: paid._sum.payable_vnd ?? ZERO }
  }
}
