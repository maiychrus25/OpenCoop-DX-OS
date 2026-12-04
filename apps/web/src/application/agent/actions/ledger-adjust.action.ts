// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { CreateLedgerAdjustmentUseCase } from '@/application/ledger/SettlementUseCases'
import { PrismaSettlementRepository } from '@/infrastructure/db/ledger/PrismaSettlementRepository'
import { TenantGuard } from '@/lib/api/tenant-guard'
import { adjustmentSchema } from '@/lib/validations/ledger.schema'
import type { ActionDefinition } from '../action-catalog'
import { isEvidenceStale } from './journal-evidence'
import { secondPersonGrant } from './money-grant'

export type LedgerAdjustPayload = ReturnType<typeof adjustmentSchema.parse>

/** A request to add a ledger adjustment for a household: a person asks, a different manager approves, then the existing use case runs. */
export const ledgerAdjustAction: ActionDefinition<LedgerAdjustPayload> = {
  kind: 'ledger.adjust',
  titleVi: 'Điều chỉnh sổ cái hộ',
  risk: 'high',
  approverRoles: ['manager'],
  origins: ['user'],
  starters: ['accountant', 'manager'],
  autonomy: 'never',
  money: true,
  humanRequest: true,
  channels: ['web', 'telegram'],
  payloadSchema: adjustmentSchema,
  editableFields: [],
  humanOnlyFields: [],
  subjectTable: 'households',
  repeatAfterHours: null,
  expiresAfterHours: 72,
  preview(payload) {
    return [`Điều chỉnh sổ cái ${payload.amount_vnd} đồng`, `Lý do: ${payload.reason}`]
  },
  subjects(payload) {
    return [payload.household_id]
  },
  async isStale(_payload, evidence, ctx) {
    return isEvidenceStale(evidence, ctx.htxCode, ctx.loaders)
  },
  async moneyAmountVnd(payload) {
    const amount = BigInt(payload.amount_vnd)
    return amount < BigInt(0) ? -amount : amount
  },
  async execute(payload, approver, ctx) {
    await new TenantGuard(approver).household(payload.household_id)
    const entry = await new CreateLedgerAdjustmentUseCase(new PrismaSettlementRepository()).execute(approver, payload, secondPersonGrant(ctx))
    return { household_id: payload.household_id, entry_id: entry.id }
  },
}
