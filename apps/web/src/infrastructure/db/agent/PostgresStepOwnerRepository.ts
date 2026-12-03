// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { PilotStepCode } from '@/domain/agent/pilot-raci'
import type { StepOwner, StepOwnerRepository } from '@/domain/agent/ports/StepOwnerRepository'
import { prisma } from '@/infrastructure/db/prisma.client'

export class PostgresStepOwnerRepository implements StepOwnerRepository {
  async find(htxCode: string, step: PilotStepCode): Promise<StepOwner | null> {
    const rows = await prisma.$queryRaw<{ accountable_user_id: string; backup_user_id: string | null }[]>`
      SELECT o.accountable_user_id, o.backup_user_id
      FROM core.step_owners o JOIN core.htx_profiles h ON h.id = o.htx_profile_id
      WHERE h.htx_code = ${htxCode} AND o.step_code = ${step}
    `
    return rows[0] ? { accountableUserId: rows[0].accountable_user_id, backupUserId: rows[0].backup_user_id } : null
  }
}
