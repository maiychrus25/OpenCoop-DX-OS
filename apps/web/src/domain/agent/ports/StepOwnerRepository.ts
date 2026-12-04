// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { PilotStepCode } from '../pilot-raci'

export interface StepOwner {
  step: PilotStepCode
  /** A web user id (Keycloak sub), bare. */
  accountableUserId: string
  backupUserId: string | null
}

/** Reads core.step_owners: the single source of "who is accountable for this step in this cooperative". */
export interface StepOwnerRepository {
  /** The owner row of a step in the cooperative with this code, or null when none is set. */
  find(htxCode: string, step: PilotStepCode): Promise<StepOwner | null>
  /** Every owner row of the cooperative. */
  list(htxCode: string): Promise<StepOwner[]>
  /** Sets the owner and backup of a step in the cooperative with this code (one row per cooperative and step); null when there is no such cooperative. */
  upsert(htxCode: string, step: PilotStepCode, accountableUserId: string, backupUserId: string | null, actor: string): Promise<StepOwner | null>
}
