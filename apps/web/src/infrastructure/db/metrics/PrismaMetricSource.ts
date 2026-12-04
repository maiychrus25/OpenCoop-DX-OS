// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { Prisma } from '@prisma/client'
import { prisma } from '@/infrastructure/db/prisma.client'
import type { MetricSource, PeriodClosing, PeriodFacts } from '@/domain/metrics/ports/MetricSource'
import { humanRequestKinds } from '@/application/agent/action-catalog'
import { vnDayStart } from '@/application/agent/campaign/vn-day'
import { PrismaBoardSource } from '@/infrastructure/db/board/PrismaBoardSource'
import { collectSlips } from '@/infrastructure/db/ledger/PrismaSettlementRepository'
import { dayString } from '@/infrastructure/db/ledger/views'

const ZERO = BigInt(0)
const DAY_MS = 24 * 60 * 60 * 1000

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
      return { period_id: period.id, status: period.status, date_from: dayString(period.date_from), date_to: dayString(period.date_to), total_vnd: all._sum.payable_vnd ?? ZERO, paid_vnd: paid._sum.payable_vnd ?? ZERO }
    })
  }

  periodFacts(htxProfileId: string, code: string): Promise<PeriodFacts | null> {
    return snapshot(async (tx) => {
      const period = await tx.settlementPeriod.findFirst({ where: { htx_profile_id: htxProfileId, code }, select: { id: true, status: true, date_from: true, date_to: true, closed_at: true } })
      if (!period) return null
      const lines = await tx.memberSettlement.findMany({ where: { period_id: period.id }, select: { id: true, household_id: true, leaf_net_kg: true, payable_vnd: true, paid_at: true } })
      if (period.status !== 'CLOSED' || !period.closed_at) {
        return { status: period.status, closed_at: period.closed_at, next_period_closed: false, lines: lines.map((l) => ({ leaf_net_kg: l.leaf_net_kg.toString(), payable_vnd: l.payable_vnd, paid_at: l.paid_at, voided_in_window: false, adjusted_after_close: false })) }
      }
      const households = lines.map((l) => l.household_id)
      const dateFrom = dayString(period.date_from)
      const windowStart = vnDayStart(dateFrom)
      const windowEnd = new Date(vnDayStart(dayString(period.date_to)).getTime() + DAY_MS)
      // (b) the window starts at the earlier of the first day and the household's first ticket of this period, as WP24-01 says.
      const own = await tx.freshLeafTicket.groupBy({ by: ['household_id'], where: { settlement_id: { in: lines.map((l) => l.id) } }, _min: { weighed_at: true } })
      const earliest = new Map(own.map((o) => [o.household_id, o._min.weighed_at]))
      const lowerOf = (household: string) => { const first = earliest.get(household); return first && first < windowStart ? first : windowStart }
      const voided = await tx.freshLeafTicket.findMany({ where: { htx_profile_id: htxProfileId, status: 'VOIDED', household_id: { in: households }, weighed_at: { lt: windowEnd } }, select: { household_id: true, weighed_at: true } })
      const voidedIn = new Set(voided.filter((t) => t.weighed_at >= lowerOf(t.household_id)).map((t) => t.household_id))
      // (c) after this closing and before the next period's closing; no upper bound while there is no next one.
      const next = await tx.settlementPeriod.findFirst({ where: { htx_profile_id: htxProfileId, status: 'CLOSED', closed_at: { gt: period.closed_at } }, orderBy: { closed_at: 'asc' }, select: { closed_at: true } })
      const adjusted = await tx.memberLedgerEntry.findMany({
        where: { htx_profile_id: htxProfileId, entry_type: 'ADJUSTMENT', household_id: { in: households }, created_at: { gt: period.closed_at, ...(next?.closed_at ? { lt: next.closed_at } : {}) } },
        select: { household_id: true },
      })
      const adjustedIn = new Set(adjusted.map((e) => e.household_id))
      return {
        status: period.status,
        closed_at: period.closed_at,
        next_period_closed: next !== null,
        lines: lines.map((l) => ({ leaf_net_kg: l.leaf_net_kg.toString(), payable_vnd: l.payable_vnd, paid_at: l.paid_at, voided_in_window: voidedIn.has(l.household_id), adjusted_after_close: adjustedIn.has(l.household_id) })),
      }
    })
  }

  async periodsEnding(htxProfileId: string, from: string, to: string): Promise<PeriodClosing[]> {
    const rows = await prisma.settlementPeriod.findMany({
      where: { htx_profile_id: htxProfileId, date_to: { gte: new Date(`${from}T00:00:00Z`), lte: new Date(`${to}T00:00:00Z`) } },
      orderBy: { date_to: 'asc' },
      select: { code: true, date_to: true, status: true, closed_at: true },
    })
    return rows.map((r) => ({ code: r.code, date_to: dayString(r.date_to), status: r.status, closed_at: r.closed_at }))
  }

  async periodsClosedSince(htxProfileId: string, since: Date): Promise<PeriodClosing[]> {
    const rows = await prisma.settlementPeriod.findMany({
      where: { htx_profile_id: htxProfileId, status: 'CLOSED', closed_at: { gte: since } },
      orderBy: { closed_at: 'asc' },
      select: { code: true, date_to: true, status: true, closed_at: true },
    })
    return rows.map((r) => ({ code: r.code, date_to: dayString(r.date_to), status: r.status, closed_at: r.closed_at }))
  }

  async agentEnabled(htxProfileId: string): Promise<boolean> {
    const htx = await prisma.htxProfile.findUnique({ where: { id: htxProfileId }, select: { htx_code: true } })
    if (!htx) return false
    const rows = await prisma.$queryRaw<{ enabled: boolean }[]>`SELECT EXISTS (SELECT 1 FROM platform.agent_settings WHERE htx_code = ${htx.htx_code} AND enabled) AS enabled`
    return rows[0]?.enabled === true
  }

  async humanDecisions(htxProfileId: string, from: Date, to: Date) {
    const htx = await prisma.htxProfile.findUnique({ where: { id: htxProfileId }, select: { htx_code: true } })
    if (!htx) return { decided: 0, approved: 0 }
    // The set of the HPDI "I" axis (a person decided, autopilot out, the human-request kinds out), with this metric's own window.
    const rows = await prisma.$queryRaw<{ decided: number; approved: number }[]>`
      SELECT count(*)::int AS decided, count(*) FILTER (WHERE status <> 'rejected')::int AS approved
      FROM platform.agent_proposals
      WHERE htx_code = ${htx.htx_code} AND decided_at >= ${from} AND decided_at < ${to}
        AND status IN ('approved', 'executed', 'failed', 'sent_to_staff_app', 'rejected')
        AND decision_channel IS DISTINCT FROM 'autopilot'
        AND kind <> ALL(${humanRequestKinds()}::text[])`
    return rows[0] ?? { decided: 0, approved: 0 }
  }

  async agentDecisions(htxProfileId: string, from: Date, to: Date) {
    const htxCode = await this.htxCode(htxProfileId)
    if (!htxCode) return { decided: 0, approved: 0 }
    // `humanDecisions` restricted to the agent origin: an assistant or MCP draft (the user origin) is a person's request, not an AI proposal.
    const rows = await prisma.$queryRaw<{ decided: number; approved: number }[]>`
      SELECT count(*)::int AS decided, count(*) FILTER (WHERE status <> 'rejected')::int AS approved
      FROM platform.agent_proposals
      WHERE htx_code = ${htxCode} AND decided_at >= ${from} AND decided_at < ${to}
        AND status IN ('approved', 'executed', 'failed', 'sent_to_staff_app', 'rejected')
        AND origin = 'agent'
        AND decision_channel IS DISTINCT FROM 'autopilot'
        AND kind <> ALL(${humanRequestKinds()}::text[])`
    return rows[0] ?? { decided: 0, approved: 0 }
  }

  async agentExecutions(htxProfileId: string, from: Date, to: Date) {
    const htxCode = await this.htxCode(htxProfileId)
    if (!htxCode) return { run: 0, ok: 0 }
    // A proposal enters when it was decided (or, for an expired one, when it expired); only `executed_ok` is a success.
    const rows = await prisma.$queryRaw<{ run: number; ok: number }[]>`
      SELECT count(*)::int AS run, count(*) FILTER (WHERE execution_status = 'executed_ok')::int AS ok
      FROM platform.agent_proposals
      WHERE htx_code = ${htxCode} AND origin = 'agent'
        AND execution_status IN ('executed_ok', 'exec_failed', 'stale', 'expired', 'bookkeeping_pending')
        AND COALESCE(decided_at, expires_at) >= ${from} AND COALESCE(decided_at, expires_at) < ${to}
        AND kind <> ALL(${humanRequestKinds()}::text[])`
    return rows[0] ?? { run: 0, ok: 0 }
  }

  async agentCostAndOutcomes(htxProfileId: string, scope: string, from: Date, to: Date) {
    const htxCode = await this.htxCode(htxProfileId)
    if (!htxCode) return { costUsd: '0.0000', unknownCostRuns: 0, achieved: 0 }
    const agent = scope.startsWith('agent:') ? scope.slice('agent:'.length) : null
    // Same unknown predicate as the budget guard: a finished run with a paid call and no cost. A running run has no cost yet and is not counted.
    const runs = await prisma.$queryRaw<{ cost: string; unknown: number }[]>`
      SELECT coalesce(sum(cost_estimate), 0)::numeric(14,4)::text AS cost,
             count(*) FILTER (WHERE cost_status = 'unknown' AND cost_estimate IS NULL)::int AS unknown
      FROM platform.agent_runs
      WHERE htx_code = ${htxCode} AND status <> 'running' AND finished_at >= ${from} AND finished_at < ${to}
        AND (${agent}::text IS NULL OR agent = ${agent})`
    // Windowed by the time of the LATEST verdict of a linked improvement of the same cooperative (after_4w if present, else after_2w: the
    // expressions of `measuredBetween`), not by the time of the execution: a verdict comes 14 and 28 days after it. EXISTS counts a proposal once.
    const outcomes = await prisma.$queryRaw<{ achieved: number }[]>`
      SELECT count(*)::int AS achieved
      FROM platform.agent_proposals p
      WHERE p.htx_code = ${htxCode} AND p.origin = 'agent' AND p.outcome_status = 'verified_achieved' AND p.execution_status = 'executed_ok'
        AND EXISTS (
          SELECT 1 FROM platform.improvements i
          WHERE i.htx_code = p.htx_code AND i.proposal_id = p.id
            AND COALESCE((i.effect->'after_4w'->>'at')::timestamptz, (i.effect->'after_2w'->>'at')::timestamptz) >= ${from}
            AND COALESCE((i.effect->'after_4w'->>'at')::timestamptz, (i.effect->'after_2w'->>'at')::timestamptz) < ${to})
        AND (${agent}::text IS NULL OR p.agent = ${agent})`
    return { costUsd: runs[0]?.cost ?? '0.0000', unknownCostRuns: runs[0]?.unknown ?? 0, achieved: outcomes[0]?.achieved ?? 0 }
  }

  private async htxCode(htxProfileId: string): Promise<string | null> {
    return (await prisma.htxProfile.findUnique({ where: { id: htxProfileId }, select: { htx_code: true } }))?.htx_code ?? null
  }
}
