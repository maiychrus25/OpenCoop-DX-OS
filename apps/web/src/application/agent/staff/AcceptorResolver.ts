// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { PILOT_STEPS, type PilotRole, type PilotStepCode } from '@/domain/agent/pilot-raci'
import type { StepOwnerRepository } from '@/domain/agent/ports/StepOwnerRepository'
import type { StaffAssigneeDirectory } from './StaffAssigneeDirectory'

export interface Acceptors {
  /** The web user ids that may accept or reject the step now. */
  userIds: string[]
  /** True when no owner (nor backup) of the step is active and any active manager stands in: A is no longer one person (WP05-01 D2). */
  degraded: boolean
}

const USER_PREFIX = 'user:'

/**
 * Who is accountable for a step right now, resolved at the moment somebody acts (WP05-01 D2): the owner of core.step_owners if still
 * active in the directory with the role of the step's A, else the backup, else any active manager (degraded). A task that is not a
 * pilot step has no owner row and goes straight to the managers. The directory failing is a PolicyCheckUnavailableError: never a yes.
 */
export class AcceptorResolver {
  constructor(
    private readonly owners: Pick<StepOwnerRepository, 'find'>,
    private readonly directory: Pick<StaffAssigneeDirectory, 'usersStrictWithRoles'>
  ) {}

  async resolve(htxCode: string, step: PilotStepCode | null): Promise<Acceptors> {
    const role: PilotRole = step ? PILOT_STEPS[step].accountable : 'manager'
    const owner = step ? await this.owners.find(htxCode, step) : null
    if (owner) {
      const active = await this.ids(htxCode, role)
      if (active.has(owner.accountableUserId)) return { userIds: [owner.accountableUserId], degraded: false }
      if (owner.backupUserId && active.has(owner.backupUserId)) return { userIds: [owner.backupUserId], degraded: false }
    }
    return { userIds: Array.from(await this.ids(htxCode, 'manager')), degraded: true }
  }

  private async ids(htxCode: string, role: PilotRole): Promise<Set<string>> {
    const users = await this.directory.usersStrictWithRoles(htxCode, [role])
    return new Set(users.map((u) => (u.ref.startsWith(USER_PREFIX) ? u.ref.slice(USER_PREFIX.length) : u.ref)))
  }
}
