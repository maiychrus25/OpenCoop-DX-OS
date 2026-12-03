// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { z } from 'zod'
import { VoidFreshLeafTicketUseCase } from '@/application/weighing/VoidFreshLeafTicketUseCase'
import { PrismaFreshLeafTicketRepository } from '@/infrastructure/db/weighing/PrismaFreshLeafTicketRepository'
import { TenantGuard } from '@/lib/api/tenant-guard'
import { leafTicketVoidSchema } from '@/lib/validations/weighing.schema'
import type { ActionDefinition } from '../action-catalog'
import { isEvidenceStale } from './journal-evidence'
import { secondPersonGrant } from './money-grant'

const ticketVoidPayloadSchema = z.object({ ticket_id: z.string().trim().min(1).max(100) }).merge(leafTicketVoidSchema).strict()

export type TicketVoidPayload = z.infer<typeof ticketVoidPayloadSchema>

/** A request to void a fresh leaf ticket: a person asks, a different manager approves, then the existing use case runs. */
export const ticketVoidAction: ActionDefinition<TicketVoidPayload> = {
  kind: 'ticket.void',
  titleVi: 'Huỷ phiếu cân',
  risk: 'high',
  approverRoles: ['manager'],
  origins: ['user'],
  starters: ['accountant', 'manager'],
  autonomy: 'never',
  money: true,
  humanRequest: true,
  channels: ['web', 'telegram'],
  payloadSchema: ticketVoidPayloadSchema,
  editableFields: [],
  humanOnlyFields: [],
  subjectTable: 'fresh_leaf_tickets',
  repeatAfterHours: null,
  expiresAfterHours: 72,
  preview(payload) {
    return ['Huỷ một phiếu cân thu mua', `Lý do: ${payload.reason}`]
  },
  subjects(payload) {
    return [payload.ticket_id]
  },
  async isStale(_payload, evidence, ctx) {
    return isEvidenceStale(evidence, ctx.htxCode, ctx.loaders)
  },
  async moneyAmountVnd(payload, approver) {
    const ticket = await new PrismaFreshLeafTicketRepository().get(approver.htxProfileId, payload.ticket_id)
    return ticket ? BigInt(ticket.amount_vnd) : null
  },
  async execute(payload, approver, ctx) {
    await new TenantGuard(approver).leafTicket(payload.ticket_id)
    const ticket = await new VoidFreshLeafTicketUseCase(new PrismaFreshLeafTicketRepository()).execute(
      approver,
      payload.ticket_id,
      payload.reason,
      secondPersonGrant(ctx)
    )
    return { ticket_id: payload.ticket_id, status: ticket.status }
  },
}
