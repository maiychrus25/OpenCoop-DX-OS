// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { RejectionAuditEvent, RejectionAuditRepository } from '@/domain/audit/ports/RejectionAuditRepository'
import { prisma } from '@/infrastructure/db/prisma.client'

/** Its own transaction, opened after the refused one has rolled back; the cooperative is the subject, as the autopilot events do. */
export class PrismaRejectionAuditRepository implements RejectionAuditRepository {
  async record({ op, actor, htxCode, details }: RejectionAuditEvent): Promise<void> {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('dxos.actor', ${actor}, true)`
      await tx.$executeRaw`SELECT audit.record_event('web', ${op}, ${htxCode}, ${JSON.stringify(details)}::jsonb)`
    })
  }
}
