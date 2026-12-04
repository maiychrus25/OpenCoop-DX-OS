// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ConflictError, ForbiddenError, NotFoundError } from '@/domain/errors'
import type { DataProvenance } from '@/domain/shared/data-provenance'
import type { DataQualityIssue, DataQualityIssueRepository } from '@/domain/data-quality/ports/DataQualityIssueRepository'
import type { DqDimension, DqOwnerRole, DqSeverity, DqStatus } from '@/domain/data-quality/rules'

export interface DqActor {
  htxProfileId: string
  userId: string
  role: DqOwnerRole | 'farmer'
}

/**
 * What the queue screen gets. `acknowledged_by_id` and `resolved_by_id` are present only for a manager and absent (not null) for anyone else.
 * The resolution note is staff free text: it is shown here and stored in the row, and goes nowhere else.
 */
export interface DataQualityIssueView {
  id: string
  rule_id: string
  severity: DqSeverity
  dimension: DqDimension
  source_table: string
  source_record_id: string
  status: DqStatus
  owner_role: DqOwnerRole
  exclude_from_kpi: boolean
  data_status: DataProvenance
  detail: Record<string, unknown> | null
  detected_at: string
  acknowledged_at: string | null
  resolved_at: string | null
  resolution_note: string | null
  resolution_ref: string | null
  acknowledged_by_id?: string | null
  resolved_by_id?: string | null
}

const DIMENSIONS: Record<string, DqDimension> = { COMP: 'completeness', FRESH: 'freshness', VAL: 'validity' }
const ALL_OWNER_ROLES: readonly DqOwnerRole[] = ['manager', 'accountant', 'officer']
const CLOSED: readonly DqStatus[] = ['RESOLVED', 'DISMISSED']

/** A manager sees every item of the cooperative; an accountant and an officer only the items owned by their own role; a farmer none. */
export function visibleOwnerRoles(role: DqActor['role']): readonly DqOwnerRole[] {
  if (role === 'manager') return ALL_OWNER_ROLES
  if (role === 'accountant' || role === 'officer') return [role]
  throw new ForbiddenError('Forbidden')
}

export function toIssueView(issue: DataQualityIssue, role: DqActor['role']): DataQualityIssueView {
  const iso = (d: Date | null) => (d ? d.toISOString() : null)
  const view: DataQualityIssueView = {
    id: issue.id,
    rule_id: issue.rule_id,
    severity: issue.severity as DqSeverity,
    // The rule id is DQ-<DIMENSION>-NN, and the table's CHECK keeps it so.
    dimension: DIMENSIONS[issue.rule_id.split('-')[1]],
    source_table: issue.source_table,
    source_record_id: issue.source_record_id,
    status: issue.status,
    owner_role: issue.owner_role,
    exclude_from_kpi: issue.exclude_from_kpi,
    data_status: issue.data_status,
    detail: issue.detail,
    detected_at: issue.detected_at.toISOString(),
    acknowledged_at: iso(issue.acknowledged_at),
    resolved_at: iso(issue.resolved_at),
    resolution_note: issue.resolution_note,
    resolution_ref: issue.resolution_ref,
  }
  if (role === 'manager') {
    view.acknowledged_by_id = issue.acknowledged_by_id
    view.resolved_by_id = issue.resolved_by_id
  }
  return view
}

/**
 * The item as the caller may act on it. An id that is not the cooperative's and an id that does not exist are the same 404; an item of another
 * owner role is the same 404 (only the owner role or the manager acts, and a role never learns that an id it cannot see exists).
 */
async function loadForAction(repo: DataQualityIssueRepository, actor: DqActor, id: string): Promise<DataQualityIssue> {
  if (actor.role === 'farmer') throw new ForbiddenError('Forbidden')
  const issue = await repo.get(actor.htxProfileId, id)
  if (!issue) throw new NotFoundError()
  if (actor.role !== 'manager' && actor.role !== issue.owner_role) throw new NotFoundError()
  return issue
}

const closed = () => new ConflictError('DQ_ISSUE_CLOSED', 'Mục này đã được đóng, không sửa được nữa.')

export class ListDataQualityIssuesUseCase {
  constructor(private readonly repo: DataQualityIssueRepository) {}

  /**
   * Items of the actor's cooperative and visible roles, newest first, for one status. A closed item (RESOLVED or DISMISSED) shows up only under
   * its own status; an item of another cooperative never shows up under any.
   */
  async execute(actor: DqActor, query: { status: DqStatus; limit: number; cursor: string | null }) {
    const roles = visibleOwnerRoles(actor.role)
    const page = await this.repo.list(actor.htxProfileId, roles, query.status, query.limit, query.cursor)
    return { items: page.items.map((i) => toIssueView(i, actor.role)), next_cursor: page.next_cursor }
  }
}

export class AcknowledgeDataQualityIssueUseCase {
  constructor(private readonly repo: DataQualityIssueRepository) {}

  /** OPEN to ACKNOWLEDGED. An item already acknowledged is returned as it is, without a second write. */
  async execute(actor: DqActor, id: string): Promise<DataQualityIssueView> {
    const issue = await loadForAction(this.repo, actor, id)
    if (CLOSED.includes(issue.status)) throw closed()
    if (issue.status === 'ACKNOWLEDGED') return toIssueView(issue, actor.role)
    const updated = await this.repo.acknowledge(actor.htxProfileId, id, actor.userId)
    if (updated) return toIssueView(updated, actor.role)
    // Someone else moved it between the read and the write.
    const now = await this.repo.get(actor.htxProfileId, id)
    if (!now || CLOSED.includes(now.status)) throw closed()
    return toIssueView(now, actor.role)
  }
}

export class ResolveDataQualityIssueUseCase {
  constructor(private readonly repo: DataQualityIssueRepository) {}

  /** Never automatic and never touches a stored figure: a person closes the item, with a note. The repository's single guarded UPDATE decides a race. */
  async execute(actor: DqActor, id: string, input: { outcome: 'RESOLVED' | 'DISMISSED'; note: string; ref: string | null }): Promise<DataQualityIssueView> {
    const issue = await loadForAction(this.repo, actor, id)
    if (input.outcome === 'DISMISSED' && issue.severity === 'P0_BLOCKER' && actor.role !== 'manager') {
      throw new ForbiddenError('Chỉ quản lý được bỏ qua mục chặn (P0).', 'DQ_DISMISS_FORBIDDEN')
    }
    if (CLOSED.includes(issue.status)) throw closed()
    const updated = await this.repo.resolve(actor.htxProfileId, id, actor.userId, input.outcome, input.note, input.ref)
    if (!updated) throw closed()
    return toIssueView(updated, actor.role)
  }
}
