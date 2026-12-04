// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { prisma } from '@/infrastructure/db/prisma.client'
import type { AppendResult, MetricObservationRepository, NewMetricObservation, StoredMetricObservation } from '@/domain/metrics/ports/MetricObservationRepository'

const json = (value: unknown) => (value === null ? null : JSON.stringify(value))

/** Inserts and reads `core.metric_observations`. The table refuses UPDATE and DELETE by its own trigger; nothing here tries. */
export class PrismaMetricObservationRepository implements MetricObservationRepository {
  async append(row: NewMetricObservation): Promise<AppendResult> {
    // Raw, so the numbers are cast from their text ("7.0" stays 7.0; a client decimal would drop the zero). ON CONFLICT DO NOTHING on
    // the unique key: two runs at once add one row, and a run never touches an old one.
    const inserted = await prisma.$queryRaw<{ id: string }[]>`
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
    const stored = await prisma.$queryRaw<{ source_hash: string }[]>`
      SELECT source_hash FROM core.metric_observations
      WHERE htx_profile_id = ${row.htx_profile_id} AND metric_id = ${row.metric_id} AND version = ${row.version} AND scope_key = ${row.scope_key}
        AND period_from = ${row.period_from} AND period_to = ${row.period_to} AND as_of = ${row.as_of}`
    return { added: false, stored_hash: stored[0]?.source_hash ?? '' }
  }

  async newestFor(htxProfileId: string, metricId: string, version: number, scopeKey: string) {
    const rows = await prisma.$queryRaw<{ id: string; source_hash: string }[]>`
      SELECT o.id, o.source_hash FROM core.metric_observations o
      WHERE o.htx_profile_id = ${htxProfileId} AND o.metric_id = ${metricId} AND o.version = ${version} AND o.scope_key = ${scopeKey}
        AND NOT EXISTS (SELECT 1 FROM core.metric_observations s WHERE s.supersedes_id = o.id)
      ORDER BY o.as_of DESC, o.created_at DESC LIMIT 1`
    return rows[0] ?? null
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
