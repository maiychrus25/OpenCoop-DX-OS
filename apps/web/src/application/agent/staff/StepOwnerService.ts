// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { isPilotStepCode, PILOT_STEP_CODES, PILOT_STEPS, type PilotRole, type PilotStepCode } from '@/domain/agent/pilot-raci'
import type { StepOwnerRepository } from '@/domain/agent/ports/StepOwnerRepository'
import { ForbiddenError, NotFoundError, UnprocessableError } from '@/domain/errors'
import type { StaffAssigneeDirectory } from './StaffAssigneeDirectory'

export interface StepOwnerViewer {
  userId: string
  role: string
  htxCode: string
}

export interface StepOwnerView {
  step_code: string
  step_title_vi: string
  /** The role the RACI names as accountable for the step; both people must hold it. */
  accountable_role: PilotRole
  accountable_user_id: string | null
  backup_user_id: string | null
}

const USER_PREFIX = 'user:'

/** Who is accountable for each pilot step of one cooperative (core.step_owners): managers read and set it, for their own cooperative only. */
export class StepOwnerService {
  constructor(
    private readonly owners: Pick<StepOwnerRepository, 'list' | 'upsert'>,
    private readonly directory: Pick<StaffAssigneeDirectory, 'usersStrictWithRoles'>
  ) {}

  async list(viewer: StepOwnerViewer): Promise<StepOwnerView[]> {
    this.assertManager(viewer)
    const rows = new Map((await this.owners.list(viewer.htxCode)).map((o) => [o.step, o]))
    return PILOT_STEP_CODES.filter((code) => PILOT_STEPS[code].needsAcceptance).map((code) => this.view(code, rows.get(code)))
  }

  /** Both people must be active members of this cooperative holding the role the RACI names for A of the step; the backup is a different person. */
  async set(viewer: StepOwnerViewer, stepCode: string, accountableUserId: string, backupUserId: string | null): Promise<StepOwnerView> {
    this.assertManager(viewer)
    if (!isPilotStepCode(stepCode)) throw new NotFoundError('Không có bước này.')
    // The table's CHECK allows every pilot step (it may hold more later); the service decides which are in use: only steps with acceptance, never the money steps.
    if (!PILOT_STEPS[stepCode].needsAcceptance) throw new UnprocessableError('INVALID_STEP_OWNER', 'Bước này không dùng nghiệm thu nên không đặt người chịu trách nhiệm ở đây.')
    if (backupUserId !== null && backupUserId === accountableUserId) throw new UnprocessableError('INVALID_STEP_OWNER', 'Người thay thế phải khác người chịu trách nhiệm.')
    const active = new Set((await this.directory.usersStrictWithRoles(viewer.htxCode, [PILOT_STEPS[stepCode].accountable])).map((u) => u.ref.slice(USER_PREFIX.length)))
    for (const id of [accountableUserId, backupUserId]) {
      if (id !== null && !active.has(id)) throw new UnprocessableError('INVALID_STEP_OWNER', 'Người này không phải thành viên đang hoạt động của HTX với vai phù hợp cho bước này.')
    }
    const saved = await this.owners.upsert(viewer.htxCode, stepCode, accountableUserId, backupUserId, `user:${viewer.userId}`)
    if (!saved) throw new NotFoundError('Không tìm thấy HTX.')
    return this.view(stepCode, saved)
  }

  private assertManager(viewer: StepOwnerViewer): void {
    if (viewer.role !== 'manager') throw new ForbiddenError('Chỉ trưởng HTX xem hoặc đặt người chịu trách nhiệm được.')
  }

  private view(code: PilotStepCode, owner?: { accountableUserId: string; backupUserId: string | null }): StepOwnerView {
    const step = PILOT_STEPS[code]
    return { step_code: code, step_title_vi: step.titleVi, accountable_role: step.accountable, accountable_user_id: owner?.accountableUserId ?? null, backup_user_id: owner?.backupUserId ?? null }
  }
}
