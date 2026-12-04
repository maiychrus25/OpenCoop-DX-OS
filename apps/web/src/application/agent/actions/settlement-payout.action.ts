// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { z } from 'zod'
import { RecordPayoutUseCase } from '@/application/ledger/SettlementUseCases'
import { PrismaSettlementRepository } from '@/infrastructure/db/ledger/PrismaSettlementRepository'
import { payoutSchema } from '@/lib/validations/ledger.schema'
import type { ActionDefinition } from '../action-catalog'
import { isEvidenceStale } from './journal-evidence'
import { secondPersonGrant } from './money-grant'

const id = z.string().trim().min(1).max(100)
const settlementPayoutPayloadSchema = z.object({ period_id: id, line_id: id }).merge(payoutSchema).strict()

export type SettlementPayoutPayload = z.infer<typeof settlementPayoutPayloadSchema>

/** A request to record the payout of a settlement line: a person asks, a different manager approves, then the existing use case runs. */
export const settlementPayoutAction: ActionDefinition<SettlementPayoutPayload> = {
  kind: 'settlement.payout',
  titleVi: 'Ghi chi trả quyết toán',
  risk: 'high',
  approverRoles: ['manager'],
  origins: ['user'],
  starters: ['accountant', 'manager'],
  autonomy: 'never',
  money: true,
  humanRequest: true,
  channels: ['web', 'telegram'],
  payloadSchema: settlementPayoutPayloadSchema,
  editableFields: [],
  humanOnlyFields: [],
  subjectTable: 'member_settlements',
  repeatAfterHours: null,
  expiresAfterHours: 72,
  preview(payload, _subjects, evidence) {
    const row = evidence?.rows.find((r) => r.table === 'member_settlements' && r.id === payload.line_id)
    const payable = row?.values?.payable_vnd
    const how = payload.method === 'CASH' ? 'tiền mặt' : 'chuyển khoản'
    return [typeof payable === 'string' ? `Ghi chi trả ${payable} đồng bằng ${how}` : `Ghi chi trả một dòng quyết toán bằng ${how}`]
  },
  subjects(payload) {
    return [payload.line_id]
  },
  async isStale(_payload, evidence, ctx) {
    return isEvidenceStale(evidence, ctx.htxCode, ctx.loaders)
  },
  async moneyAmountVnd(payload, approver) {
    const lines = await new PrismaSettlementRepository().closedLines(approver.htxProfileId, payload.period_id)
    const line = lines.find((l) => l.id === payload.line_id)
    return line ? BigInt(line.payable_vnd) : null
  },
  async execute(payload, approver, ctx) {
    const line = await new RecordPayoutUseCase(new PrismaSettlementRepository()).execute(
      approver,
      payload.period_id,
      payload.line_id,
      { method: payload.method, ref: payload.ref },
      secondPersonGrant(ctx)
    )
    return { line_id: payload.line_id, paid_at: line.paid_at }
  },
}
