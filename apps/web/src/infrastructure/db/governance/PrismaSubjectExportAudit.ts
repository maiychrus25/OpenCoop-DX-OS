// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { PrismaClient } from '@prisma/client'
import type { SubjectExportAudit, SubjectExportAuditEvent } from '@/application/governance/ExportSubjectDataUseCase'

/**
 * One event in the hash-chained audit log (audit.record_event), written in the same transaction that names the manager as actor.
 * Ids, codes, levels and counts only: the event never carries a value, a name, a phone or a bank account.
 */
export class PrismaSubjectExportAudit implements SubjectExportAudit {
  constructor(private readonly prisma: PrismaClient) {}

  async record(event: SubjectExportAuditEvent): Promise<void> {
    const op = event.outcome === 'exported' ? 'dsr.export.completed' : 'dsr.export.refused'
    const details = {
      actor: event.actorId,
      request_id: event.requestId,
      htx_profile_id: event.htxId,
      code: event.code,
      datasets: event.datasets,
      exported_total: event.datasets.reduce((sum, d) => sum + d.exported, 0),
      withheld_total: event.datasets.reduce((sum, d) => sum + d.withheld, 0),
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('dxos.actor', ${`user:${event.actorId}`}, true)`
      await tx.$executeRaw`SELECT audit.record_event('web', ${op}, ${event.requestId}, ${JSON.stringify(details)}::jsonb)`
    })
  }
}
