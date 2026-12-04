// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { Prisma } from '@prisma/client'
import { prisma } from '@/infrastructure/db/prisma.client'
import type { MetricDefinitionRow, MetricFigureRepository, PublishedMetricObservation } from '@/domain/metrics/ports/MetricFigureRepository'
import { MetricFigureBusyError, type AppendResult, type MetricObservationRepository, type NewMetricObservation, type StoredMetricObservation, type SupersedeResult } from '@/domain/metrics/ports/MetricObservationRepository'

type Client = Pick<typeof prisma, '$queryRaw'>

/**
 * Modest. Prisma checks `timeout` only between statements, so it cannot cut a wait inside the lock statement: that wait is bounded by
 * `SET LOCAL lock_timeout` (Postgres, SQLSTATE 55P03). P2028 (transaction expired) can still follow a slow statement; both are `busy`.
 */
const TX_OPTIONS = { timeout: 10_000, maxWait: 5_000 }

/** The text the advisory lock of a figure is taken on: one place, so a test builds the very same key. */
export const metricLockKey = (htxProfileId: string, metricId: string, version: number, scopeKey: string) => `${htxProfileId}|${metricId}@${version}|${scopeKey}`

/** The engine reports a failed raw statement as a known request error P2010 whose `meta.code` is the SQLSTATE (the message also carries it); the exact shape lives in the native engine, so all are checked. */
export const isLockTimeout = (error: unknown) => {
  const e = error as { code?: string; message?: string; meta?: { code?: string; message?: string } } | null
  return e?.code === 'P2010' && (e.meta?.code === '55P03' || /55P03|lock timeout/i.test(`${e.message ?? ''} ${e.meta?.message ?? ''}`))
}

const json = (value: unknown) => (value === null ? null : JSON.stringify(value))

/** Inserts and reads `core.metric_observations`. The table refuses UPDATE and DELETE by its own trigger; nothing here tries. The read doors use the `MetricFigureRepository` half. */
export class PrismaMetricObservationRepository implements MetricObservationRepository, MetricFigureRepository {
  append(row: NewMetricObservation): Promise<AppendResult> {
    return insert(prisma, row)
  }

  /**
   * The newest row of the figure, read and written under one transaction-scoped advisory lock on (cooperative, metric@version, scope):
   * two runs at once cannot both supersede the same row, so the chain never forks. One key is locked at a time, so no two writers
   * can wait on each other.
   */
  async appendSuperseding(row: NewMetricObservation, supersedeAsOf: Date): Promise<SupersedeResult> {
    try {
      return await this.superseding(row, supersedeAsOf)
    } catch (error) {
      if (isLockTimeout(error)) throw new MetricFigureBusyError()
      throw error
    }
  }

  private superseding(row: NewMetricObservation, supersedeAsOf: Date): Promise<SupersedeResult> {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`
      // $executeRaw: the function returns void, which $queryRaw cannot deserialize (the house pattern of every other advisory lock).
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${metricLockKey(row.htx_profile_id, row.metric_id, row.version, row.scope_key)}, 0))`
      const newest = await tx.$queryRaw<{ id: string; source_hash: string; as_of: Date }[]>`
        SELECT o.id, o.source_hash, o.as_of FROM core.metric_observations o
        WHERE o.htx_profile_id = ${row.htx_profile_id} AND o.metric_id = ${row.metric_id} AND o.version = ${row.version} AND o.scope_key = ${row.scope_key}
          AND NOT EXISTS (SELECT 1 FROM core.metric_observations s WHERE s.supersedes_id = o.id)
        ORDER BY o.as_of DESC, o.created_at DESC LIMIT 1`
      if (!newest[0]) {
        const first = await insert(tx, row)
        return first.added ? { kind: 'inserted' as const } : { kind: 'changed' as const, stored_hash: first.stored_hash }
      }
      if (newest[0].source_hash === row.source_hash) return { kind: 'existing' as const }
      // This run read before a run that already wrote a newer row: its figure is the older one and must not go on top.
      if (newest[0].as_of.getTime() > supersedeAsOf.getTime()) return { kind: 'existing' as const }
      const next = await insert(tx, { ...row, as_of: supersedeAsOf, supersedes_id: newest[0].id })
      if (next.added) {
        // Same transaction as the insert: the replacement and its trace stand or fall together. Ids, hashes and the writer's label only.
        const event = JSON.stringify({ previous_id: newest[0].id, metric_id: row.metric_id, version: row.version, scope_key: row.scope_key, old_hash: newest[0].source_hash, new_hash: row.source_hash, published_by: row.published_by })
        await tx.$executeRaw`SELECT audit.record_event('web', 'metric.observation.superseded', ${next.id}, ${event}::jsonb)`
      }
      return next.added ? { kind: 'superseded' as const, previous_id: newest[0].id } : { kind: 'changed' as const, stored_hash: next.stored_hash }
    }, TX_OPTIONS)
  }

  latest(htxProfileId: string, metricId: string, version: number, scopeKey: string | null, windowDays: number | null) {
    const scope = scopeKey === null ? Prisma.sql`o.scope_key LIKE 'period:%'` : Prisma.sql`o.scope_key = ${scopeKey}`
    const window = windowDays === null ? Prisma.sql`TRUE` : Prisma.sql`EXTRACT(EPOCH FROM (o.period_to - o.period_from)) = ${windowDays * 86400}::numeric`
    return prisma.$queryRaw<PublishedMetricObservation[]>`
      SELECT o.id, o.metric_id, o.version, o.scope_key, o.as_of, o.state, o.value::text AS value, o.numerator::text AS numerator, o.denominator::text AS denominator,
        o.data_status, o.detail, o.quality, o.source_ref->>'read_at' AS read_at, o.period_from, o.period_to, o.source_hash, o.published_by, o.supersedes_id, o.created_at
      FROM core.metric_observations o
      WHERE o.htx_profile_id = ${htxProfileId} AND o.metric_id = ${metricId} AND o.version = ${version} AND ${scope} AND ${window}
        AND NOT EXISTS (SELECT 1 FROM core.metric_observations s WHERE s.supersedes_id = o.id)
      ORDER BY o.period_to DESC, o.as_of DESC, o.created_at DESC
      LIMIT 1`.then((rows) => rows[0] ?? null)
  }

  chain(htxProfileId: string, id: string, limit: number) {
    return prisma.$queryRaw<{ id: string; as_of: Date; source_hash: string; created_at: Date }[]>`
      WITH RECURSIVE c AS (
        SELECT o.id, o.as_of, o.source_hash, o.created_at, o.supersedes_id, 1 AS depth
        FROM core.metric_observations o WHERE o.id = ${id} AND o.htx_profile_id = ${htxProfileId}
        UNION ALL
        SELECT p.id, p.as_of, p.source_hash, p.created_at, p.supersedes_id, c.depth + 1
        FROM core.metric_observations p JOIN c ON p.id = c.supersedes_id WHERE p.htx_profile_id = ${htxProfileId} AND c.depth < ${limit}
      )
      SELECT id, as_of, source_hash, created_at FROM c ORDER BY depth LIMIT ${limit}`
  }

  definition(metricId: string, version: number) {
    return prisma.$queryRaw<MetricDefinitionRow[]>`
      SELECT metric_id, version, window_kind, aggregation, formula_ref, source, change_note, status
      FROM core.metric_definitions WHERE metric_id = ${metricId} AND version = ${version}`.then((rows) => rows[0] ?? null)
  }

  forPeriod(htxProfileId: string, code: string, from: Date, to: Date) {
    // `value::text` keeps the scale the writer stored. Every statement filters on the cooperative.
    return prisma.$queryRaw<StoredMetricObservation[]>`
      SELECT DISTINCT ON (o.metric_id, o.version, o.scope_key)
        o.id, o.metric_id, o.version, o.scope_key, o.as_of, o.state, o.value::text AS value, o.data_status, o.detail, o.quality, o.source_ref->>'read_at' AS read_at
      FROM core.metric_observations o
      WHERE o.htx_profile_id = ${htxProfileId}
        AND (o.scope_key = ${`period:${code}`}
             OR (o.scope_key = 'htx' AND o.period_from = ${from} AND o.period_to = ${to})
             OR (o.scope_key = 'htx' AND o.metric_id = 'ai.proposal_approval_rate' AND o.as_of = ${to}))
        AND NOT EXISTS (SELECT 1 FROM core.metric_observations s WHERE s.supersedes_id = o.id)
      ORDER BY o.metric_id, o.version, o.scope_key, o.as_of DESC, o.created_at DESC`
  }
}

/** Raw, so the numbers are cast from their text ("7.0" stays 7.0). ON CONFLICT DO NOTHING on the unique key: a run never touches an old row. */
async function insert(client: Client, row: NewMetricObservation): Promise<AppendResult> {
  const inserted = await client.$queryRaw<{ id: string }[]>`
    INSERT INTO core.metric_observations
      (id, htx_profile_id, metric_id, version, scope_key, period_from, period_to, as_of, published_by, value, numerator, denominator,
       state, data_status, detail, quality, source_ref, source_hash, supersedes_id)
    VALUES
      (gen_random_uuid()::text, ${row.htx_profile_id}, ${row.metric_id}, ${row.version}, ${row.scope_key}, ${row.period_from}, ${row.period_to}, ${row.as_of}, ${row.published_by},
       ${row.value}::numeric, ${row.numerator}::numeric, ${row.denominator}::numeric,
       ${row.state}, ${row.data_status}, ${json(row.detail)}::jsonb, ${json(row.quality)}::jsonb, ${json(row.source_ref)}::jsonb, ${row.source_hash}, ${row.supersedes_id})
    ON CONFLICT (htx_profile_id, metric_id, version, scope_key, period_from, period_to, as_of) DO NOTHING
    RETURNING id`
  if (inserted.length === 1) return { added: true, id: inserted[0].id }
  const stored = await client.$queryRaw<{ source_hash: string }[]>`
    SELECT source_hash FROM core.metric_observations
    WHERE htx_profile_id = ${row.htx_profile_id} AND metric_id = ${row.metric_id} AND version = ${row.version} AND scope_key = ${row.scope_key}
      AND period_from = ${row.period_from} AND period_to = ${row.period_to} AND as_of = ${row.as_of}`
  return { added: false, stored_hash: stored[0]?.source_hash ?? '' }
}
