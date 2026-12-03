// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { z } from 'zod'
import { StaffAssigneeDirectory } from '@/application/agent/staff/StaffAssigneeDirectory'
import { AcceptorResolver } from '@/application/agent/staff/AcceptorResolver'
import { StepOwnerService } from '@/application/agent/staff/StepOwnerService'
import { StaffTaskService } from '@/application/agent/staff/StaffTaskService'
import { ValidationError } from '@/domain/errors'
import { PostgresStaffTaskRepository } from '@/infrastructure/db/agent/PostgresStaffTaskRepository'
import { PostgresStepOwnerRepository } from '@/infrastructure/db/agent/PostgresStepOwnerRepository'
import { PrismaStaffSyncRepository } from '@/infrastructure/db/agent/PrismaStaffSyncRepository'
import { KeycloakAdminAdapter } from '@/infrastructure/db/auth/keycloak-admin.adapter'

export function staffTaskService(): StaffTaskService {
  const directory = new StaffAssigneeDirectory(new KeycloakAdminAdapter(), new PrismaStaffSyncRepository())
  return new StaffTaskService(new PostgresStaffTaskRepository(), directory, new AcceptorResolver(new PostgresStepOwnerRepository(), directory))
}

export function stepOwnerService(): StepOwnerService {
  return new StepOwnerService(new PostgresStepOwnerRepository(), new StaffAssigneeDirectory(new KeycloakAdminAdapter(), new PrismaStaffSyncRepository()))
}

const taskIdSchema = z.string().uuid()

/** The `[id]` of a task route (the context's params may be a promise). */
export async function taskIdOf(context: unknown): Promise<string> {
  const { params } = context as { params: Promise<{ id: string }> | { id: string } }
  const parsed = taskIdSchema.safeParse((await params).id)
  if (!parsed.success) throw new ValidationError('Mã việc không hợp lệ')
  return parsed.data
}
