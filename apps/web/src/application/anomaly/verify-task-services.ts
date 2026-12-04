// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { CreateProposalUseCase } from '@/application/agent/CreateProposalUseCase'
import { StaffAssigneeDirectory } from '@/application/agent/staff/StaffAssigneeDirectory'
import { decisionUseCase } from '@/application/telegram/telegram-services'
import { PrismaAnomalySource } from '@/infrastructure/db/anomaly/PrismaAnomalySource'
import { PostgresVerifyTaskRepository } from '@/infrastructure/db/anomaly/PostgresVerifyTaskRepository'
import { PrismaProposalRepository } from '@/infrastructure/db/agent/PrismaProposalRepository'
import { PrismaStaffSyncRepository } from '@/infrastructure/db/agent/PrismaStaffSyncRepository'
import { KeycloakAdminAdapter } from '@/infrastructure/db/auth/keycloak-admin.adapter'
import { isDemoInstallation } from '@/lib/flags/two-person-money'
import { AnomalyDrilldownUseCase } from './AnomalyDrilldownUseCase'
import { VerifyTaskUseCase } from './VerifyTaskUseCase'

/** The same proposal and decision use cases every other action runs through; nothing here writes a task or a proposal by itself. */
export function verifyTask(): VerifyTaskUseCase {
  return new VerifyTaskUseCase({
    hypothesis: (tenant, signal, window) =>
      new AnomalyDrilldownUseCase(new PrismaAnomalySource()).execute(
        { htxProfileId: tenant.htxProfileId, packs: tenant.enabledPacks },
        signal,
        window,
        isDemoInstallation() ? 'synthetic' : 'real'
      ),
    holdsRole: async (htxCode, assigneeRef, role) =>
      (await new StaffAssigneeDirectory(new KeycloakAdminAdapter(), new PrismaStaffSyncRepository()).usersStrictWithRoles(htxCode, [role])).some((u) => u.ref === assigneeRef),
    actions: new PostgresVerifyTaskRepository(),
    create: new CreateProposalUseCase(new PrismaProposalRepository()),
    decide: decisionUseCase(),
  })
}
