// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { Prisma } from '@prisma/client'
import { prisma } from '@/infrastructure/db/prisma.client'
import { MAX_DRIVER_VALUES, MAX_EVIDENCE_IDS, type DayWindow, type DriverInput } from '@/domain/anomaly/drilldown'
import type { AnomalySource, SignalCounts } from '@/domain/anomaly/ports/AnomalySource'
import { vnDayStart } from '@/application/agent/campaign/vn-day'

const DAY_MS = 24 * 60 * 60_000
/** Start of the day after `day` in Vietnam: the exclusive end of a window that includes `day`. */
const endExclusive = (day: string) => new Date(vnDayStart(day).getTime() + DAY_MS)
const NOT_STATED = '(không ghi)'
// Text typed by staff: trimmed, and a blank one is "not stated". It is returned as a breakdown label only; nothing here logs it.
const typed = (column: string) => Prisma.raw(`COALESCE(NULLIF(btrim(${column}), ''), '${NOT_STATED}')`)

type Spec = {
  htxProfileId: string
  /** FROM clause with alias `t` for the counted record. */
  from: Prisma.Sql
  /** Always applies: the denominator's rows. */
  denominator: Prisma.Sql
  /** The numerator's rows among them. */
  numerator: Prisma.Sql
  current: Prisma.Sql
  baseline: Prisma.Sql
  /** Both windows together. */
  span: Prisma.Sql
  newestFirst: Prisma.Sql
  /** Dimension name to its SQL expression and, when it needs one, a FROM clause that adds a join; `numeratorOnly` when the value exists only on numerator rows (a void reason), so only those rows are read and no denominator is returned. */
  dimensions: Record<string, { expr: Prisma.Sql; from?: Prisma.Sql; numeratorOnly?: boolean }>
}

type Counted = { cur_n: number; cur_k: number; base_n: number; base_k: number }
type Row = { value: string; cur_k: number; cur_n: number; base_k: number; base_n: number }
const LIMIT = Prisma.raw(String(MAX_DRIVER_VALUES + 1))
const EVIDENCE_LIMIT = Prisma.raw(String(MAX_EVIDENCE_IDS))

async function read(spec: Spec): Promise<SignalCounts> {
  const { htxProfileId: id } = spec
  const [totals] = await prisma.$queryRaw<Counted[]>(Prisma.sql`
    SELECT count(*) FILTER (WHERE ${spec.current})::int AS cur_n,
           count(*) FILTER (WHERE ${spec.current} AND ${spec.numerator})::int AS cur_k,
           count(*) FILTER (WHERE ${spec.baseline})::int AS base_n,
           count(*) FILTER (WHERE ${spec.baseline} AND ${spec.numerator})::int AS base_k
    FROM ${spec.from} WHERE t.htx_profile_id = ${id} AND ${spec.denominator} AND ${spec.span}`)

  const drivers: DriverInput[] = []
  for (const [dimension, { expr, from, numeratorOnly }] of Object.entries(spec.dimensions)) {
    const den = (n: number) => (numeratorOnly ? null : n)
    // Each value counts its numerator rows and its denominator rows in both windows; values with no numerator row in either window are left out.
    const rows = await prisma.$queryRaw<Row[]>(Prisma.sql`
      SELECT ${expr} AS value,
             count(DISTINCT t.id) FILTER (WHERE ${spec.current} AND ${spec.numerator})::int AS cur_k,
             count(DISTINCT t.id) FILTER (WHERE ${spec.current})::int AS cur_n,
             count(DISTINCT t.id) FILTER (WHERE ${spec.baseline} AND ${spec.numerator})::int AS base_k,
             count(DISTINCT t.id) FILTER (WHERE ${spec.baseline})::int AS base_n
      FROM ${from ?? spec.from} WHERE t.htx_profile_id = ${id} AND ${spec.denominator} AND ${spec.span}${numeratorOnly ? Prisma.sql` AND ${spec.numerator}` : Prisma.empty}
      GROUP BY 1 HAVING count(*) FILTER (WHERE ${spec.numerator}) > 0
      ORDER BY cur_k DESC, base_k DESC, value ASC LIMIT ${LIMIT}`)
    const listed = rows.slice(0, MAX_DRIVER_VALUES)
    drivers.push(...listed.map((r) => ({
      dimension, value: r.value,
      current: { numerator: r.cur_k, denominator: den(r.cur_n) }, baseline: { numerator: r.base_k, denominator: den(r.base_n) },
    })))
    // The rest is summed only when values were cut off, so an overlapping dimension (a batch with two grades) never goes negative.
    if (rows.length > MAX_DRIVER_VALUES) {
      const rest = (total: number, pick: (r: Row) => number) => Math.max(0, total - listed.reduce((n, r) => n + pick(r), 0))
      drivers.push({
        dimension, value: null,
        // `other` covers every row of the window that is not in a listed value, including values left out for having no numerator row.
        current: { numerator: rest(totals.cur_k, (r) => r.cur_k), denominator: den(rest(totals.cur_n, (r) => r.cur_n)) },
        baseline: { numerator: rest(totals.base_k, (r) => r.base_k), denominator: den(rest(totals.base_n, (r) => r.base_n)) },
      })
    }
  }

  const evidence = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT t.id FROM ${spec.from}
    WHERE t.htx_profile_id = ${id} AND ${spec.denominator} AND ${spec.numerator} AND ${spec.current}
    ORDER BY ${spec.newestFirst} LIMIT ${EVIDENCE_LIMIT}`)

  return {
    current: { numerator: totals.cur_k, denominator: totals.cur_n },
    baseline: { numerator: totals.base_k, denominator: totals.base_n },
    drivers,
    evidenceIds: evidence.map((r) => r.id),
  }
}

export class PrismaAnomalySource implements AnomalySource {
  voidRate(htxProfileId: string, current: DayWindow, baseline: DayWindow) {
    const [cs, ce, bs, be] = [vnDayStart(current.from), endExclusive(current.to), vnDayStart(baseline.from), endExclusive(baseline.to)]
    const inWindow = (from: Date, to: Date) => Prisma.sql`(t.weighed_at >= ${from} AND t.weighed_at < ${to})`
    return read({
      htxProfileId,
      from: Prisma.sql`fresh_leaf_tickets t`,
      denominator: Prisma.sql`TRUE`,
      numerator: Prisma.sql`t.status = 'VOIDED'`,
      current: inWindow(cs, ce), baseline: inWindow(bs, be), span: inWindow(bs, ce),
      newestFirst: Prisma.sql`t.weighed_at DESC, t.id ASC`,
      dimensions: {
        created_by_id: { expr: Prisma.sql`t.created_by_id` },
        // Only a voided ticket has a reason: a valid ticket never counts here, a blank or missing reason on a voided one is "not stated".
        void_reason: { expr: typed('t.void_reason'), numeratorOnly: true },
        grade_id: { expr: Prisma.sql`t.grade_id` },
        // weighed_at is stored in UTC; the hour is the Vietnam clock's, '00' to '23'.
        hour_of_day: { expr: Prisma.sql`to_char((t.weighed_at AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Ho_Chi_Minh', 'HH24')` },
      },
    })
  }

  outOfBandRate(htxProfileId: string, current: DayWindow, baseline: DayWindow) {
    // processed_on is a calendar date: a window is its days, both included.
    const inDays = (w: DayWindow) => Prisma.sql`(t.processed_on >= ${w.from}::date AND t.processed_on <= ${w.to}::date)`
    return read({
      htxProfileId,
      from: Prisma.sql`processing_batches t`,
      denominator: Prisma.sql`t.status = 'FINISHED'`,
      numerator: Prisma.sql`t.out_of_band = TRUE`,
      current: inDays(current), baseline: inDays(baseline), span: inDays({ from: baseline.from, to: current.to }),
      newestFirst: Prisma.sql`t.processed_on DESC, t.id ASC`,
      dimensions: {
        shift: { expr: typed('t.shift') },
        master_name: { expr: typed('t.master_name') },
        // A batch has one output per grade: it counts once under each grade it made.
        grade: { expr: Prisma.sql`o.grade::text`, from: Prisma.sql`processing_batches t JOIN processing_batch_outputs o ON o.batch_id = t.id` },
      },
    })
  }
}
