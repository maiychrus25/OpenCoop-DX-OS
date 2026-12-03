// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { PilotStepCode } from '../pilot-raci'

export interface StepOwner {
  /** A web user id (Keycloak sub), bare. */
  accountableUserId: string
  backupUserId: string | null
}

/** Reads core.step_owners: the single source of "who is accountable for this step in this cooperative". */
export interface StepOwnerRepository {
  /** The owner row of a step in the cooperative with this code, or null when none is set. */
  find(htxCode: string, step: PilotStepCode): Promise<StepOwner | null>
}
