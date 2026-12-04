// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { StaffAssigneeDirectory } from '@/application/agent/staff/StaffAssigneeDirectory'
import { PrismaHpdiMiniAssessmentRepository } from '@/infrastructure/db/hpdi/PrismaHpdiMiniAssessmentRepository'
import { PrismaStaffSyncRepository } from '@/infrastructure/db/agent/PrismaStaffSyncRepository'
import { KeycloakAdminAdapter } from '@/infrastructure/db/auth/keycloak-admin.adapter'
import { PostgresDxJourneyStore, PostgresJourneyReaders } from '@/infrastructure/db/dx-journey/PostgresDxJourneyStore'
import { DxJourneyService, MissingJourneyEvidenceSource } from './DxJourneyService'

export function dxJourney(): DxJourneyService {
  return new DxJourneyService({
    store: new PostgresDxJourneyStore(),
    readers: new PostgresJourneyReaders(),
    snapshots: new PrismaHpdiMiniAssessmentRepository(),
    directory: new StaffAssigneeDirectory(new KeycloakAdminAdapter(), new PrismaStaffSyncRepository()),
    evidence: new MissingJourneyEvidenceSource(),
  })
}
