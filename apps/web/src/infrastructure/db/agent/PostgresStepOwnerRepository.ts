// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { PilotStepCode } from '@/domain/agent/pilot-raci'
import type { StepOwner, StepOwnerRepository } from '@/domain/agent/ports/StepOwnerRepository'
import { prisma } from '@/infrastructure/db/prisma.client'

type Row = { step_code: PilotStepCode; accountable_user_id: string; backup_user_id: string | null }
const toOwner = (r: Row): StepOwner => ({ step: r.step_code, accountableUserId: r.accountable_user_id, backupUserId: r.backup_user_id })

export class PostgresStepOwnerRepository implements StepOwnerRepository {
  async find(htxCode: string, step: PilotStepCode): Promise<StepOwner | null> {
    const rows = await prisma.$queryRaw<Row[]>`
      SELECT o.step_code, o.accountable_user_id, o.backup_user_id
      FROM core.step_owners o JOIN core.htx_profiles h ON h.id = o.htx_profile_id
      WHERE h.htx_code = ${htxCode} AND o.step_code = ${step}
    `
    return rows[0] ? toOwner(rows[0]) : null
  }

  async list(htxCode: string): Promise<StepOwner[]> {
    const rows = await prisma.$queryRaw<Row[]>`
      SELECT o.step_code, o.accountable_user_id, o.backup_user_id
      FROM core.step_owners o JOIN core.htx_profiles h ON h.id = o.htx_profile_id
      WHERE h.htx_code = ${htxCode}
    `
    return rows.map(toOwner)
  }

  async upsert(htxCode: string, step: PilotStepCode, accountableUserId: string, backupUserId: string | null, actor: string): Promise<StepOwner | null> {
    // The row's audit event comes from the dxos_audit_row trigger; the actor is the one set for this transaction.
    const rows = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('dxos.actor', ${actor}, true)`
      return tx.$queryRaw<Row[]>`
      INSERT INTO core.step_owners (htx_profile_id, step_code, accountable_user_id, backup_user_id)
      SELECT h.id, ${step}, ${accountableUserId}, ${backupUserId} FROM core.htx_profiles h WHERE h.htx_code = ${htxCode}
      ON CONFLICT (htx_profile_id, step_code)
      DO UPDATE SET accountable_user_id = EXCLUDED.accountable_user_id, backup_user_id = EXCLUDED.backup_user_id, updated_at = now()
      RETURNING step_code, accountable_user_id, backup_user_id
    `
    })
    return rows[0] ? toOwner(rows[0]) : null
  }
}
