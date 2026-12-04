// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { Prisma } from '@prisma/client'
import type { JourneyReaders, JourneyStore, JourneyTask, NewJourneyRecord } from '@/application/dx-journey/DxJourneyService'
import { ConflictError } from '@/domain/errors'
import type { JourneyRecord } from '@/domain/dx-journey/journey-rules'
import type { DataProvenance } from '@/domain/shared/data-provenance'
import { PrismaStrategyPlanRepository } from '@/infrastructure/db/agent/PrismaStrategyPlanRepository'
import { prisma } from '@/infrastructure/db/prisma.client'

type Row = {
  id: string
  htx_code: string
  cycle_no: number
  seq: number
  stage: JourneyRecord['stage']
  recorded_at: Date
  recorded_by: string
  data_status: DataProvenance
  assessment_snapshot_id: string | null
  formula_version: string | null
  mini_version: string | null
  pain_vi: string | null
  metric_name_vi: string | null
  metric_unit: string | null
  metric_window_days: number | null
  metric_source_vi: string | null
  baseline_value: number | null
  stop_criteria_vi: string | null
  sponsor_user_id: string | null
  owner_user_id: string | null
  backup_user_id: string | null
  goal_key: string | null
  next_action_task_id: string | null
  after_value: number | null
  decision: 'hold' | 'integrate' | 'stop' | null
  decision_note_vi: string | null
  decided_by: string | null
}

// numeric columns are read as float8 so the web gets numbers; ids as text.
const COLUMNS = Prisma.raw(`id::text AS id, htx_code, cycle_no, seq, stage, recorded_at, recorded_by, data_status, assessment_snapshot_id, formula_version,
  mini_version, pain_vi, metric_name_vi, metric_unit, metric_window_days, metric_source_vi, baseline_value::float8 AS baseline_value, stop_criteria_vi,
  sponsor_user_id, owner_user_id, backup_user_id, goal_key, next_action_task_id::text AS next_action_task_id, after_value::float8 AS after_value,
  decision, decision_note_vi, decided_by`)

/** The stage columns are non-null by the table's CHECKs, so the assertions below hold for every row the database accepted. */
function toRecord(r: Row): JourneyRecord {
  const base = { id: r.id, htxCode: r.htx_code, cycleNo: r.cycle_no, seq: r.seq, recordedAt: r.recorded_at.toISOString(), recordedBy: r.recorded_by, dataStatus: r.data_status }
  switch (r.stage) {
    case 'assessment':
      return { ...base, stage: 'assessment', assessmentSnapshotId: r.assessment_snapshot_id!, formulaVersion: r.formula_version!, miniVersion: r.mini_version! }
    case 'pain':
      return {
        ...base, stage: 'pain', painVi: r.pain_vi!, metricNameVi: r.metric_name_vi!, metricUnit: r.metric_unit!, metricWindowDays: r.metric_window_days!,
        metricSourceVi: r.metric_source_vi!, baselineValue: r.baseline_value, stopCriteriaVi: r.stop_criteria_vi!, sponsorUserId: r.sponsor_user_id!,
      }
    case 'quick_win':
      return { ...base, stage: 'quick_win', ownerUserId: r.owner_user_id!, backupUserId: r.backup_user_id, goalKey: r.goal_key!, nextActionTaskId: r.next_action_task_id! }
    case 'review':
      return { ...base, stage: 'review', afterValue: r.after_value, decision: r.decision!, decisionNoteVi: r.decision_note_vi!, decidedBy: r.decided_by! }
  }
}

/** Raw SQL reports a unique violation as P2010 with the SQLSTATE in meta.code (23505), not as P2002. */
function isUniqueViolation(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  return error.code === 'P2002' || (error.code === 'P2010' && String((error.meta as { code?: string } | undefined)?.code) === '23505')
}

const CONFLICT_VI = 'Có người vừa ghi một bước khác vào hành trình này. Hãy tải lại rồi thử lại.'

/** SQL only; every statement names the cooperative. The table is append-only (a trigger refuses UPDATE and DELETE), so nothing here changes or deletes a row. */
export class PostgresDxJourneyStore implements JourneyStore {
  async currentCycle(htxCode: string): Promise<JourneyRecord[]> {
    const rows = await prisma.$queryRaw<Row[]>`
      SELECT ${COLUMNS} FROM platform.dx_journey_records
      WHERE htx_code = ${htxCode} AND cycle_no = (SELECT max(cycle_no) FROM platform.dx_journey_records WHERE htx_code = ${htxCode})
      ORDER BY seq`
    return rows.map(toRecord)
  }

  async earlier(htxCode: string, beforeCycle: number, limit: number): Promise<JourneyRecord[]> {
    const rows = await prisma.$queryRaw<Row[]>`
      SELECT ${COLUMNS} FROM platform.dx_journey_records
      WHERE htx_code = ${htxCode} AND cycle_no < ${beforeCycle}::int
      ORDER BY cycle_no DESC, seq DESC LIMIT ${limit}::int`
    return rows.map(toRecord)
  }

  /** The unique key (cooperative, cycle, seq) makes the loser of two simultaneous posts fail: that is a 409, never a 500. */
  async append(row: NewJourneyRecord): Promise<JourneyRecord> {
    const f = row as Partial<Record<string, string | number | null>>
    try {
      // One transaction: the actor is set for the audit trigger (it names the person, not the database role), then the insert.
      // A 23505 inside it surfaces as P2002 or as P2010 carrying 23505; both are handled below.
      const rows = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('dxos.actor', ${`user:${row.recordedBy}`}, true)`
        return tx.$queryRaw<Row[]>`
        INSERT INTO platform.dx_journey_records (
          htx_code, cycle_no, seq, stage, recorded_by, data_status, assessment_snapshot_id, formula_version, mini_version,
          pain_vi, metric_name_vi, metric_unit, metric_window_days, metric_source_vi, baseline_value, stop_criteria_vi, sponsor_user_id,
          owner_user_id, backup_user_id, goal_key, next_action_task_id, after_value, decision, decision_note_vi, decided_by)
        VALUES (
          ${row.htxCode}, ${row.cycleNo}::int, ${row.seq}::int, ${row.stage}, ${row.recordedBy}, ${row.dataStatus},
          ${f.assessmentSnapshotId ?? null}::text, ${f.formulaVersion ?? null}::text, ${f.miniVersion ?? null}::text,
          ${f.painVi ?? null}::text, ${f.metricNameVi ?? null}::text, ${f.metricUnit ?? null}::text, ${f.metricWindowDays ?? null}::int, ${f.metricSourceVi ?? null}::text,
          ${f.baselineValue ?? null}::numeric, ${f.stopCriteriaVi ?? null}::text, ${f.sponsorUserId ?? null}::text,
          ${f.ownerUserId ?? null}::text, ${f.backupUserId ?? null}::text, ${f.goalKey ?? null}::text, ${f.nextActionTaskId ?? null}::uuid,
          ${f.afterValue ?? null}::numeric, ${f.decision ?? null}::text, ${f.decisionNoteVi ?? null}::text, ${f.decidedBy ?? null}::text)
        RETURNING ${COLUMNS}`
      })
      return toRecord(rows[0])
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictError('JOURNEY_CONFLICT', CONFLICT_VI)
      throw error
    }
  }
}

type TaskRow = { id: string; title_vi: string; assignee_name: string; status: JourneyTask['status']; closed_reason: string | null; goal_key: string | null }
const TASK_COLUMNS = Prisma.raw('id::text AS id, title_vi, assignee_name, status, closed_reason, goal_key')
const toTask = (r: TaskRow): JourneyTask => ({ id: r.id, titleVi: r.title_vi, assigneeName: r.assignee_name, status: r.status, closedReason: r.closed_reason, goalKey: r.goal_key })

/** Reads the adopted plan and one task, both bound to the cooperative. A task or plan of another cooperative is never visible. */
export class PostgresJourneyReaders implements JourneyReaders {
  /** The adopted plan of this season, found the way the strategy screens find it; an older season's plan does not count. */
  async adoptedGoals(htxCode: string, season: string): Promise<{ key: string; labelVi: string }[] | null> {
    const plan = await new PrismaStrategyPlanRepository().adoptedFor(htxCode, season)
    return plan ? plan.goals.map((g) => ({ key: g.key, labelVi: g.label_vi ?? g.key })) : null
  }

  async task(htxCode: string, id: string): Promise<JourneyTask | null> {
    const rows = await prisma.$queryRaw<TaskRow[]>`
      SELECT ${TASK_COLUMNS} FROM platform.staff_tasks WHERE htx_code = ${htxCode} AND id = ${id}::uuid`
    return rows[0] ? toTask(rows[0]) : null
  }

  /** The order of the tasks screen (due date, creation, id). The cooperative is in the SQL; the service still applies the write's own rule to what comes back. */
  async openTasksOfGoals(htxCode: string, goalKeys: readonly string[], limit: number): Promise<JourneyTask[]> {
    const rows = await prisma.$queryRaw<TaskRow[]>`
      SELECT ${TASK_COLUMNS} FROM platform.staff_tasks
      WHERE htx_code = ${htxCode} AND status <> 'done' AND goal_key = ANY(${[...goalKeys]}::text[])
      ORDER BY due_date ASC, created_at ASC, id ASC
      LIMIT ${limit}::int`
    return rows.map(toTask)
  }
}
