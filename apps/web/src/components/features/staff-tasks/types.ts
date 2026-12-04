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
  priority?: 'must' | 'should' | 'could' | 'wont' | null
}

export interface AssigneeOption {
  ref: string
  name: string
  role?: 'officer' | 'manager'
}
