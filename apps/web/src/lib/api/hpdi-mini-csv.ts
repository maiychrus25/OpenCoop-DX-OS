// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { DATA_PROVENANCE_LABELS_VI } from '@/domain/shared/data-provenance'
import { HPDI_EVIDENCE_STALE_DAYS, evaluateEvidenceFreshness } from '@/domain/hpdi/hpdi-mini'
import type { HpdiMiniRole } from '@/domain/hpdi/hpdi-mini-assessment'
import type { SnapshotRow } from '@/domain/hpdi/ports/HpdiMiniAssessmentRepository'
import { toCsv } from '@/infrastructure/db/weighing/csv'

const ROLE_VI: Record<HpdiMiniRole, string> = { manager: 'quản lý', officer: 'cán bộ', accountant: 'kế toán' }
const vnDate = (d: Date) => d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' })

export const HPDI_MINI_CSV_HEADER = ['Phương pháp', 'Ngày đánh giá', 'H', 'P', 'D', 'I', 'Mức', 'Nguồn dữ liệu', 'Số người trả lời', 'Vai đã trả lời']

/** One row for the published result, then one per stored answer as "Người trả lời n (vai)". Never a user id, a name or a phone number. */
/**
 * A stale snapshot (same 90-day rule as the card) stays exportable as a dated record, but its source cell says it is not current evidence.
 */
export function hpdiMiniCsv(s: SnapshotRow, now: Date = new Date()): { csv: string; filename: string } {
  const answers = Object.values(s.responses).sort((a, b) => a.answeredAt.localeCompare(b.answeredAt) || a.role.localeCompare(b.role))
  const roles = Array.from(new Set(answers.map((r) => ROLE_VI[r.role])))
  const source = evaluateEvidenceFreshness(s.assessedAt, now) === 'fresh'
    ? DATA_PROVENANCE_LABELS_VI[s.dataStatus]
    : `${DATA_PROVENANCE_LABELS_VI.insufficient_evidence} (đã quá ${HPDI_EVIDENCE_STALE_DAYS} ngày)`
  const rows = [
    [s.miniMethodId, vnDate(s.assessedAt), String(s.hTenths / 10), String(s.pTenths / 10), String(s.dTenths / 10), String(s.iTenths / 10), String(s.level), source, String(s.respondentCount), roles.join('; ')],
    ...answers.map((r, i) => [`Người trả lời ${i + 1} (${ROLE_VI[r.role]})`, vnDate(new Date(r.answeredAt)), '', String(r.answers.P), String(r.answers.D), String(r.answers.I), '', '', '', '']),
  ]
  return { csv: toCsv(HPDI_MINI_CSV_HEADER, rows), filename: `hpdi-mini-${vnDate(s.assessedAt)}.csv` }
}
