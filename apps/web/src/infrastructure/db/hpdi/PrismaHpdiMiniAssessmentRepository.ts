// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { Prisma } from '@prisma/client'
import { prisma } from '@/infrastructure/db/prisma.client'
import { ConflictError } from '@/domain/errors'
import type { HpdiMiniResponse } from '@/domain/hpdi/hpdi-mini-assessment'
import type { AssessmentRow, HpdiMiniAssessmentRepository, NewSnapshot, SnapshotRow } from '@/domain/hpdi/ports/HpdiMiniAssessmentRepository'

interface RawAssessment {
  id: string
  htx_profile_id: string
  status: 'collecting' | 'published'
  responses: Record<string, HpdiMiniResponse>
  row_version: number
  created_by: string
  created_at: Date
  updated_at: Date
  published_at: Date | null
}

interface RawSnapshot extends Pick<NewSnapshot, 'level' | 'answers'> {
  responses: Record<string, HpdiMiniResponse>
  id: string
  htx_profile_id: string
  assessment_id: string
  p_tenths: number
  d_tenths: number
  i_tenths: number
  h_tenths: number
  respondent_count: number
  input_hash: string
  rounding_policy: string
  data_status: 'real' | 'synthetic'
  assessed_at: Date
  published_by: string
  supersedes_id: string | null
  created_at: Date
}

const toAssessment = (r: RawAssessment): AssessmentRow => ({
  id: r.id,
  htxProfileId: r.htx_profile_id,
  status: r.status,
  responses: r.responses,
  rowVersion: r.row_version,
  createdBy: r.created_by,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  publishedAt: r.published_at,
})

const toSnapshot = (r: RawSnapshot): SnapshotRow => ({
  id: r.id,
  htxProfileId: r.htx_profile_id,
  assessmentId: r.assessment_id,
  miniMethodId: 'hpdi-mini@1.0.0',
  formulaMethodId: 'hpdi-formula@1.0.0',
  roundingPolicy: r.rounding_policy,
  isOfficial: false,
  pTenths: r.p_tenths,
  dTenths: r.d_tenths,
  iTenths: r.i_tenths,
  hTenths: r.h_tenths,
  level: r.level,
  answers: r.answers,
  responses: r.responses,
  respondentCount: r.respondent_count,
  inputHash: r.input_hash,
  dataStatus: r.data_status,
  assessedAt: r.assessed_at,
  publishedBy: r.published_by,
  supersedesId: r.supersedes_id,
  createdAt: r.created_at,
})

/** Raw SQL reports a unique violation as P2010 with the SQLSTATE in meta.code (23505), not as P2002. */
function isUniqueViolation(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  return error.code === 'P2002' || (error.code === 'P2010' && String((error.meta as { code?: string } | undefined)?.code) === '23505')
}

const SNAPSHOT_COLUMNS = `id, htx_profile_id, assessment_id, p_tenths, d_tenths, i_tenths, h_tenths, level, answers, responses, respondent_count,
  input_hash, rounding_policy, data_status, assessed_at, published_by, supersedes_id, created_at`

/** Reads and writes core.assessments and core.assessment_snapshots. Every statement filters on the cooperative; the database refuses any change to a published row. */
export class PrismaHpdiMiniAssessmentRepository implements HpdiMiniAssessmentRepository {
  async findCollecting(htxProfileId: string): Promise<AssessmentRow | null> {
    const rows = await prisma.$queryRaw<RawAssessment[]>`
      SELECT id, htx_profile_id, status, responses, row_version, created_by, created_at, updated_at, published_at
      FROM core.assessments WHERE htx_profile_id = ${htxProfileId} AND status = 'collecting'`
    return rows[0] ? toAssessment(rows[0]) : null
  }

  async startCollecting(htxProfileId: string, createdBy: string): Promise<{ id: string; rowVersion: number }> {
    try {
      const rows = await prisma.$queryRaw<{ id: string; row_version: number }[]>`
        INSERT INTO core.assessments (htx_profile_id, mode, method_id, status, created_by)
        VALUES (${htxProfileId}, 'mini', 'hpdi-mini@1.0.0', 'collecting', ${createdBy})
        RETURNING id, row_version`
      return { id: rows[0].id, rowVersion: rows[0].row_version }
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictError('ASSESSMENT_COLLECTING', 'An assessment is already being collected for this cooperative.')
      throw error
    }
  }

  /** One statement, so two answers at once cannot lose each other: the merge happens inside the row lock. */
  async putResponse(htxProfileId: string, id: string, response: HpdiMiniResponse): Promise<{ rowVersion: number } | 'not_found' | 'closed'> {
    const updated = await prisma.$queryRaw<{ row_version: number }[]>`
      UPDATE core.assessments
      SET responses = responses || jsonb_build_object(${response.userId}::text, ${JSON.stringify(response)}::jsonb), row_version = row_version + 1, updated_at = now()
      WHERE id = ${id} AND htx_profile_id = ${htxProfileId} AND status = 'collecting'
      RETURNING row_version`
    if (updated[0]) return { rowVersion: updated[0].row_version }
    return (await this.missingOrClosed(prisma, htxProfileId, id)) ?? 'not_found'
  }

  async publish(htxProfileId: string, id: string, rowVersion: number, snapshot: NewSnapshot): Promise<SnapshotRow | 'not_found' | 'closed' | 'stale_row_version'> {
    try {
      return await this.publishInTransaction(htxProfileId, id, rowVersion, snapshot)
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictError('ASSESSMENT_SUPERSEDED', 'The latest assessment changed while publishing; reload and try again.')
      throw error
    }
  }

  private publishInTransaction(htxProfileId: string, id: string, rowVersion: number, snapshot: NewSnapshot): Promise<SnapshotRow | 'not_found' | 'closed' | 'stale_row_version'> {
    return prisma.$transaction(async (tx) => {
      const closed = await tx.$queryRaw<{ responses: Record<string, HpdiMiniResponse> }[]>`
        UPDATE core.assessments
        SET status = 'published', published_at = now(), updated_at = now(), row_version = row_version + 1
        WHERE id = ${id} AND htx_profile_id = ${htxProfileId} AND status = 'collecting' AND row_version = ${rowVersion}
        RETURNING responses`
      if (!closed[0]) {
        const why = await this.missingOrClosed(tx, htxProfileId, id)
        return why ?? 'stale_row_version'
      }
      const previous = await tx.$queryRaw<{ id: string }[]>`
        SELECT s.id FROM core.assessment_snapshots s
        WHERE s.htx_profile_id = ${htxProfileId}
          AND NOT EXISTS (SELECT 1 FROM core.assessment_snapshots n WHERE n.supersedes_id = s.id)
        ORDER BY s.created_at DESC, s.id LIMIT 1`
      // The snapshot freezes exactly what the assessment stored, never a caller's copy.
      const frozen = closed[0].responses
      // Two publishes racing on the same latest snapshot: the unique supersedes_id lets one in and refuses the other (a unique violation, mapped to ConflictError ASSESSMENT_SUPERSEDED).
      const rows = await tx.$queryRawUnsafe<RawSnapshot[]>(
        `INSERT INTO core.assessment_snapshots (htx_profile_id, assessment_id, mode, mini_method_id, formula_method_id, p_tenths, d_tenths, i_tenths, h_tenths, level,
           answers, responses, respondent_count, input_hash, data_status, assessed_at, published_by, supersedes_id)
         VALUES ($1, $2, 'mini', 'hpdi-mini@1.0.0', 'hpdi-formula@1.0.0', $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11, $12, $13::timestamptz, $14, $15)
         RETURNING ${SNAPSHOT_COLUMNS}`,
        htxProfileId, id, snapshot.pTenths, snapshot.dTenths, snapshot.iTenths, snapshot.hTenths, snapshot.level,
        JSON.stringify(snapshot.answers), JSON.stringify(frozen), Object.keys(frozen).length, snapshot.inputHash,
        snapshot.dataStatus, snapshot.assessedAt, snapshot.publishedBy, previous[0]?.id ?? null
      )
      return toSnapshot(rows[0])
    })
  }

  async latestSnapshot(htxProfileId: string): Promise<SnapshotRow | null> {
    const rows = await prisma.$queryRaw<RawSnapshot[]>`
      SELECT s.id, s.htx_profile_id, s.assessment_id, s.p_tenths, s.d_tenths, s.i_tenths, s.h_tenths, s.level, s.answers, s.responses, s.respondent_count,
        s.input_hash, s.rounding_policy, s.data_status, s.assessed_at, s.published_by, s.supersedes_id, s.created_at
      FROM core.assessment_snapshots s
      WHERE s.htx_profile_id = ${htxProfileId}
        AND NOT EXISTS (SELECT 1 FROM core.assessment_snapshots n WHERE n.supersedes_id = s.id)
      ORDER BY s.created_at DESC, s.id LIMIT 1`
    return rows[0] ? toSnapshot(rows[0]) : null
  }

  async snapshotById(htxProfileId: string, id: string): Promise<SnapshotRow | null> {
    const rows = await prisma.$queryRaw<RawSnapshot[]>`
      SELECT s.id, s.htx_profile_id, s.assessment_id, s.p_tenths, s.d_tenths, s.i_tenths, s.h_tenths, s.level, s.answers, s.responses, s.respondent_count,
        s.input_hash, s.rounding_policy, s.data_status, s.assessed_at, s.published_by, s.supersedes_id, s.created_at
      FROM core.assessment_snapshots s WHERE s.id = ${id} AND s.htx_profile_id = ${htxProfileId}`
    return rows[0] ? toSnapshot(rows[0]) : null
  }

  /** `closed` when the assessment exists in this cooperative but is no longer collecting, null when it is collecting, `not_found` when no such row. */
  private async missingOrClosed(client: Pick<typeof prisma, '$queryRaw'>, htxProfileId: string, id: string): Promise<'not_found' | 'closed' | null> {
    const rows = await client.$queryRaw<{ status: string }[]>`SELECT status FROM core.assessments WHERE id = ${id} AND htx_profile_id = ${htxProfileId}`
    if (!rows[0]) return 'not_found'
    return rows[0].status === 'collecting' ? null : 'closed'
  }
}
