// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { Prisma } from '@prisma/client'
import { prisma } from '@/infrastructure/db/prisma.client'
import type { DataQualityIssue, DataQualityIssueRepository, DataQualityPage, NewDataQualityIssue, OpenIssue, OpenIssueAt } from '@/domain/data-quality/ports/DataQualityIssueRepository'
import type { DqOwnerRole, DqStatus } from '@/domain/data-quality/rules'

const COLUMNS = Prisma.sql`i.id, i.htx_profile_id, i.rule_id, i.severity, i.source_table, i.source_record_id, i.data_status, i.status, i.owner_role,
  i.exclude_from_kpi, i.detected_at, i.acknowledged_at, i.acknowledged_by_id, i.resolved_at, i.resolved_by_id, i.resolution_note, i.resolution_ref, i.detail`
const RETURNING = Prisma.sql`RETURNING id, htx_profile_id, rule_id, severity, source_table, source_record_id, data_status, status, owner_role,
  exclude_from_kpi, detected_at, acknowledged_at, acknowledged_by_id, resolved_at, resolved_by_id, resolution_note, resolution_ref, detail`

/**
 * Reads and writes `core.dq_quarantine_items`. Every statement names the cooperative. The table's own trigger refuses a delete, a change of
 * identity and a backward move; the resolving writers set `dxos.actor` so the row audit event names the person.
 */
export class PrismaDataQualityIssueRepository implements DataQualityIssueRepository {
  async file(issue: NewDataQualityIssue): Promise<{ filed: boolean; id: string }> {
    // Two tries: an open item resolved between the insert and the read leaves the key free, so the second insert files it.
    for (let attempt = 0; attempt < 2; attempt++) {
      const inserted = await prisma.$queryRaw<{ id: string }[]>`
        INSERT INTO core.dq_quarantine_items
          (id, htx_profile_id, rule_id, severity, source_table, source_record_id, data_status, status, owner_role, exclude_from_kpi, detail, detected_at)
        VALUES (gen_random_uuid()::text, ${issue.htx_profile_id}, ${issue.rule_id}, ${issue.severity}, ${issue.source_table}, ${issue.source_record_id},
                ${issue.data_status}, 'OPEN', ${issue.owner_role}, ${issue.severity === 'P0_BLOCKER'}, ${issue.detail === null ? null : JSON.stringify(issue.detail)}::jsonb, now())
        ON CONFLICT (htx_profile_id, rule_id, source_table, source_record_id) WHERE status IN ('OPEN', 'ACKNOWLEDGED') DO NOTHING
        RETURNING id`
      if (inserted[0]) return { filed: true, id: inserted[0].id }
      const open = await prisma.$queryRaw<{ id: string }[]>`
        SELECT id FROM core.dq_quarantine_items
        WHERE htx_profile_id = ${issue.htx_profile_id} AND rule_id = ${issue.rule_id} AND source_table = ${issue.source_table}
          AND source_record_id = ${issue.source_record_id} AND status IN ('OPEN', 'ACKNOWLEDGED')`
      if (open[0]) return { filed: false, id: open[0].id }
    }
    throw new Error('Data quality item could not be filed')
  }

  openFor(htxProfileId: string, sourceTable: string, recordIds: readonly string[]): Promise<OpenIssue[]> {
    if (recordIds.length === 0) return Promise.resolve([])
    return prisma.$queryRaw<OpenIssue[]>`
      SELECT id, rule_id, severity FROM core.dq_quarantine_items
      WHERE htx_profile_id = ${htxProfileId} AND source_table = ${sourceTable} AND source_record_id = ANY(${[...recordIds]}::text[])
        AND status IN ('OPEN', 'ACKNOWLEDGED')
      ORDER BY detected_at DESC, id DESC`
  }

  openWithPrefix(htxProfileId: string, sourceTable: string, prefix: string): Promise<OpenIssueAt[]> {
    // starts_with, not LIKE: a `%` or `_` in a scope key is an ordinary character, so nothing needs escaping.
    return prisma.$queryRaw<OpenIssueAt[]>`
      SELECT id, rule_id, severity, source_record_id FROM core.dq_quarantine_items
      WHERE htx_profile_id = ${htxProfileId} AND source_table = ${sourceTable} AND starts_with(source_record_id, ${prefix})
        AND status IN ('OPEN', 'ACKNOWLEDGED')
      ORDER BY detected_at DESC, id DESC`
  }

  async list(htxProfileId: string, roles: readonly DqOwnerRole[], status: DqStatus | null, limit: number, cursor: string | null): Promise<DataQualityPage> {
    if (roles.length === 0) return { items: [], next_cursor: null }
    limit = Math.max(1, Math.trunc(limit))
    const rows = await prisma.$queryRaw<DataQualityIssue[]>`
      SELECT ${COLUMNS} FROM core.dq_quarantine_items i
      WHERE i.htx_profile_id = ${htxProfileId} AND i.owner_role = ANY(${[...roles]}::text[])
        AND (${status}::text IS NULL OR i.status = ${status}::text)
        AND (${cursor}::text IS NULL OR (i.detected_at, i.id) < (SELECT c.detected_at, c.id FROM core.dq_quarantine_items c WHERE c.id = ${cursor}::text AND c.htx_profile_id = ${htxProfileId}))
      ORDER BY i.detected_at DESC, i.id DESC
      LIMIT ${limit + 1}`
    const items = rows.slice(0, limit)
    return { items, next_cursor: rows.length > limit ? items[items.length - 1].id : null }
  }

  async get(htxProfileId: string, id: string): Promise<DataQualityIssue | null> {
    const rows = await prisma.$queryRaw<DataQualityIssue[]>`
      SELECT ${COLUMNS} FROM core.dq_quarantine_items i WHERE i.id = ${id} AND i.htx_profile_id = ${htxProfileId}`
    return rows[0] ?? null
  }

  acknowledge(htxProfileId: string, id: string, actorId: string): Promise<DataQualityIssue | null> {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('dxos.actor', ${`user:${actorId}`}, true)`
      const rows = await tx.$queryRaw<DataQualityIssue[]>`
        UPDATE core.dq_quarantine_items SET status = 'ACKNOWLEDGED', acknowledged_at = now(), acknowledged_by_id = ${actorId}
        WHERE id = ${id} AND htx_profile_id = ${htxProfileId} AND status = 'OPEN' ${RETURNING}`
      return rows[0] ?? null
    })
  }

  resolve(htxProfileId: string, id: string, actorId: string, outcome: 'RESOLVED' | 'DISMISSED', note: string, ref: string | null): Promise<DataQualityIssue | null> {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('dxos.actor', ${`user:${actorId}`}, true)`
      const rows = await tx.$queryRaw<DataQualityIssue[]>`
        UPDATE core.dq_quarantine_items SET status = ${outcome}, exclude_from_kpi = false, resolved_at = now(), resolved_by_id = ${actorId},
          resolution_note = ${note}, resolution_ref = ${ref}
        WHERE id = ${id} AND htx_profile_id = ${htxProfileId} AND status IN ('OPEN', 'ACKNOWLEDGED') ${RETURNING}`
      const row = rows[0]
      if (!row) return null
      // Same transaction as the update: the event and the closing stand or fall together. The rule id, the actor and the reference only; the note stays in the row.
      const event = JSON.stringify({ rule_id: row.rule_id, actor: `user:${actorId}`, ref })
      await tx.$executeRaw`SELECT audit.record_event('web', ${outcome === 'RESOLVED' ? 'dq.issue.resolved' : 'dq.issue.dismissed'}, ${id}, ${event}::jsonb)`
      return row
    })
  }
}
