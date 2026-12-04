// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { Prisma } from '@prisma/client'
import { prisma } from '@/infrastructure/db/prisma.client'
import type { MetricObservationRepository, NewMetricObservation, StoredMetricObservation } from '@/domain/metrics/ports/MetricObservationRepository'

/** Inserts and reads `core.metric_observations`. The table refuses UPDATE and DELETE by its own trigger; nothing here tries. */
export class PrismaMetricObservationRepository implements MetricObservationRepository {
  async appendIfAbsent(row: NewMetricObservation): Promise<boolean> {
    // ON CONFLICT DO NOTHING on the unique key: two runs at once add one row, and a run never touches an old one.
    const { count } = await prisma.metricObservation.createMany({
      skipDuplicates: true,
      data: [{ ...row, detail: row.detail === null ? Prisma.DbNull : (row.detail as Prisma.InputJsonValue), quality: row.quality as Prisma.InputJsonValue, source_ref: row.source_ref as Prisma.InputJsonValue }],
    })
    return count === 1
  }

  forPeriod(htxProfileId: string, code: string, from: Date, to: Date) {
    // `value::text` keeps the scale the writer stored ("15.0", not 15). Every statement filters on the cooperative.
    return prisma.$queryRaw<StoredMetricObservation[]>`
      SELECT DISTINCT ON (metric_id, version, scope_key) metric_id, version, scope_key, as_of, state, value::text AS value, data_status, detail
      FROM core.metric_observations
      WHERE htx_profile_id = ${htxProfileId}
        AND (scope_key = ${`period:${code}`} OR (scope_key = 'htx' AND period_from = ${from} AND period_to = ${to}))
      ORDER BY metric_id, version, scope_key, created_at DESC`
  }
}
