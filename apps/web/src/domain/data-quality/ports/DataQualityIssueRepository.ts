// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { DataProvenance } from '@/domain/shared/data-provenance'
import type { DqOwnerRole, DqSeverity, DqStatus } from '@/domain/data-quality/rules'

export interface NewDataQualityIssue {
  htx_profile_id: string
  rule_id: string
  severity: DqSeverity
  source_table: string
  source_record_id: string
  data_status: DataProvenance
  owner_role: DqOwnerRole
  /** Hashes and the observation id, kept as evidence. */
  detail: Record<string, unknown> | null
}

export interface OpenIssue {
  id: string
  rule_id: string
  severity: string
}

export interface OpenIssueAt extends OpenIssue {
  source_record_id: string
}

export interface DataQualityIssue extends OpenIssue {
  htx_profile_id: string
  source_table: string
  source_record_id: string
  data_status: DataProvenance
  status: DqStatus
  owner_role: DqOwnerRole
  exclude_from_kpi: boolean
  detected_at: Date
  acknowledged_at: Date | null
  acknowledged_by_id: string | null
  resolved_at: Date | null
  resolved_by_id: string | null
  resolution_note: string | null
  resolution_ref: string | null
  detail: Record<string, unknown> | null
}

export interface DataQualityPage {
  items: DataQualityIssue[]
  /** The id to pass as `cursor` for the next page; null on the last page. */
  next_cursor: string | null
}

/** Quarantine queue of one cooperative per call. A resolved or dismissed item never changes; a new problem is a new item. */
export interface DataQualityIssueRepository {
  /** One OPEN or ACKNOWLEDGED item per key: a second call for the same key files nothing and returns the id already open. */
  file(issue: NewDataQualityIssue): Promise<{ filed: boolean; id: string }>
  /** The OPEN and ACKNOWLEDGED items of the given source records (any rule). */
  openFor(htxProfileId: string, sourceTable: string, recordIds: readonly string[]): Promise<OpenIssue[]>
  /** The OPEN and ACKNOWLEDGED items of the cooperative whose `source_record_id` starts with `prefix` (a plain prefix: no character of it is a wildcard). */
  openWithPrefix(htxProfileId: string, sourceTable: string, prefix: string): Promise<OpenIssueAt[]>
  /** Newest first; `roles` limits the owner roles the caller may see; `status` null means every status. */
  list(htxProfileId: string, roles: readonly DqOwnerRole[], status: DqStatus | null, limit: number, cursor: string | null): Promise<DataQualityPage>
  /** The item when it is the cooperative's, in any status; null otherwise (another cooperative's id and a missing id are the same answer). */
  get(htxProfileId: string, id: string): Promise<DataQualityIssue | null>
  /** OPEN to ACKNOWLEDGED. Null when the item is not the cooperative's or is not OPEN. */
  acknowledge(htxProfileId: string, id: string, actorId: string): Promise<DataQualityIssue | null>
  /** OPEN or ACKNOWLEDGED to RESOLVED or DISMISSED; the note has at least 10 characters (the table checks it too). Null when not found or already closed. */
  resolve(htxProfileId: string, id: string, actorId: string, outcome: 'RESOLVED' | 'DISMISSED', note: string, ref: string | null): Promise<DataQualityIssue | null>
}
