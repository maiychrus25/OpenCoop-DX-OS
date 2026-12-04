// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { PrismaClient } from '@prisma/client'
import { UnprocessableError } from '@/domain/errors'
import type { ExportFieldValue, TenantExportRecord } from '@/domain/export/tenant-export-bundle'
import { SUBJECT_EXPORT_ROW_CAP } from '@/domain/governance/subject-export'
import type { SubjectExportSource } from '@/application/governance/ExportSubjectDataUseCase'

const tooLarge = () => new UnprocessableError('EXPORT_TOO_LARGE', 'Dữ liệu của hộ này quá nhiều để xuất một lần. Vui lòng liên hệ quản trị hệ thống.')

/**
 * The household's own row, its leaf tickets and its input advances, with their real fields: the export module decides what leaves,
 * this class filters nothing, except that it never loads the full bank account number (WP22-03: SECRET). The cooperative and the subject are both in the WHERE clause of every query, so another cooperative's
 * household id gives no rows (never an error that says it exists). One row more than the cap is read, to tell "at the cap" from "above".
 */
export class PrismaSubjectExportSource implements SubjectExportSource {
  constructor(private readonly prisma: PrismaClient) {}

  async loadHousehold(input: { htxId: string; subjectId: string }): Promise<TenantExportRecord[]> {
    const { htxId, subjectId } = input
    const take = SUBJECT_EXPORT_ROW_CAP + 1
    const [households, tickets, advances] = await Promise.all([
      this.prisma.household.findMany({ where: { id: subjectId, htx_profile_id: htxId }, take: 1 }),
      this.prisma.freshLeafTicket.findMany({ where: { htx_profile_id: htxId, household_id: subjectId }, orderBy: { id: 'asc' }, take }),
      this.prisma.inputAdvance.findMany({ where: { htx_profile_id: htxId, household_id: subjectId }, orderBy: { id: 'asc' }, take }),
    ])
    if (tickets.length > SUBJECT_EXPORT_ROW_CAP || advances.length > SUBJECT_EXPORT_ROW_CAP) throw tooLarge()
    const text = (value: { toString(): string } | null): ExportFieldValue => (value === null ? null : value.toString())
    const iso = (value: Date | null): ExportFieldValue => (value === null ? null : value.toISOString())
    return [
      ...households.map((h): TenantExportRecord => ({
        id: h.id, htxProfileId: htxId, dataset: 'household', phone: h.phone,
        fields: { name: h.name, address: h.address, bank_bin: h.bank_bin, bank_account_name: h.bank_account_name, created_at: iso(h.created_at) },
      })),
      ...tickets.map((t): TenantExportRecord => ({
        id: t.id, htxProfileId: htxId, dataset: 'leaf_ticket',
        fields: {
          ticket_no: t.ticket_no, weighed_at: iso(t.weighed_at), gross_kg: text(t.gross_kg), deduction_pct: text(t.deduction_pct), net_kg: text(t.net_kg),
          price_vnd_per_kg: t.price_vnd_per_kg, amount_vnd: text(t.amount_vnd), status: t.status, void_reason: t.void_reason,
        },
      })),
      ...advances.map((a): TenantExportRecord => ({
        id: a.id, htxProfileId: htxId, dataset: 'input_advance',
        fields: {
          advance_no: a.advance_no, advanced_on: iso(a.advanced_on), quantity: text(a.quantity), unit_price_vnd: a.unit_price_vnd, amount_vnd: text(a.amount_vnd),
          status: a.status, void_reason: a.void_reason,
        },
      })),
    ]
  }
}
