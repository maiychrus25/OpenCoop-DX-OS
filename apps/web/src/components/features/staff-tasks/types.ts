// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

/** Mirrors the JSON of `/api/staff-tasks` (see application/agent/staff/StaffTaskService.ts). */
export type TaskStatus = 'open' | 'in_progress' | 'done'

export interface StaffTaskItem {
  id: string
  title_vi: string
  note_vi: string | null
  due_date: string
  status: TaskStatus
  assignee_ref: string
  assignee_name: string
  source_kind: string
  source_session_id: string | null
  conversation_href: string | null
  created_at: string
  /** The result the assignee wrote when handing the task over for acceptance (null before that). */
  outcome_vi: string | null
  needs_acceptance: boolean
  submitted_at: string | null
  /** In progress, needs acceptance and submitted: waiting for an acceptor. */
  awaiting_acceptance: boolean
  /** Manager reading scope=all or accept only; null for everyone else. */
  acceptance_degraded: boolean | null
  no_acceptor: boolean | null
  /** Where the task came from and the page for it this role may open (WP05-04); null when there is none. */
  source_ref: { kind: SourceRefKind; href: string } | null
  priority?: 'must' | 'should' | 'could' | 'wont' | null
}

export type SourceRefKind = 'conversation' | 'settlement' | 'leaf_ticket' | 'proposal'

/** Why a task is on the orphan list (`GET /api/staff-tasks/orphans`). */
export type OrphanReason = 'assignee_inactive' | 'no_acceptor'
export type OrphanTaskItem = StaffTaskItem & { orphan_reason: OrphanReason }

export interface AssigneeOption {
  ref: string
  name: string
  role?: 'officer' | 'manager'
}
