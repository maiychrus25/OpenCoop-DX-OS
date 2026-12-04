// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

export interface RejectionAuditEvent {
  /** `<area>.rejected`. */
  op: string
  actor: string
  htxCode: string
  /** Only what buildRejectionDetails lets through, plus the role and cooperative of the actor. */
  details: Record<string, string | number>
}

/** Appends one audit event on its own connection, so a rollback of the refused business transaction cannot take it back. */
export interface RejectionAuditRepository {
  record(event: RejectionAuditEvent): Promise<void>
}
