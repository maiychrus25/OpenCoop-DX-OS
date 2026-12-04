/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { hpdiMiniCsv } from '@/lib/api/hpdi-mini-csv'
import type { SnapshotRow } from '@/domain/hpdi/ports/HpdiMiniAssessmentRepository'

const snapshot: SnapshotRow = {
  id: 's1', htxProfileId: 'htx', assessmentId: 'a1', miniMethodId: 'hpdi-mini@1.0.0', formulaMethodId: 'hpdi-formula@1.0.0', roundingPolicy: 'half_up_1dp_h_residual', isOfficial: false,
  pTenths: 200, dTenths: 100, iTenths: 100, hTenths: 600, level: 2, answers: { P: 20, D: 10, I: 10 },
  responses: {
    'user-secret-2': { userId: 'user-secret-2', role: 'accountant', answers: { P: 10, D: 10, I: 10 }, answeredAt: '2026-12-03T02:00:00.000Z' },
    'user-secret-1': { userId: 'user-secret-1', role: 'manager', answers: { P: 20, D: 10, I: 10 }, answeredAt: '2026-12-03T01:00:00.000Z' },
  },
  respondentCount: 2, inputHash: 'a'.repeat(64), dataStatus: 'synthetic', assessedAt: new Date('2026-12-04T03:00:00Z'), publishedBy: 'user-secret-1', supersedesId: null, createdAt: new Date('2026-12-04T03:00:00Z'),
}

describe('HPDI-Mini CSV export', () => {
  it('golden CSV for a fixed snapshot, one row per answer, never a user id', () => {
    const { csv, filename } = hpdiMiniCsv(snapshot, new Date('2026-12-05T00:00:00Z'))
    expect(filename).toBe('hpdi-mini-2026-12-04.csv')
    expect(csv).toBe([
      '"Phương pháp","Ngày đánh giá","H","P","D","I","Mức","Nguồn dữ liệu","Số người trả lời","Vai đã trả lời"',
      '"hpdi-mini@1.0.0","2026-12-04","60","20","10","10","2","Dữ liệu tổng hợp (mô phỏng)","2","quản lý; kế toán"',
      '"Người trả lời 1 (quản lý)","2026-12-03","","20","10","10","","","",""',
      '"Người trả lời 2 (kế toán)","2026-12-03","","10","10","10","","","",""',
    ].join('\r\n'))
    expect(csv).not.toMatch(/user-secret/)
  })

  it('golden CSV for a stale snapshot: numbers stay, the source cell says it is no longer current evidence', () => {
    const { csv } = hpdiMiniCsv(snapshot, new Date('2027-03-10T00:00:00Z'))
    expect(csv.split('\r\n')[1]).toBe('"hpdi-mini@1.0.0","2026-12-04","60","20","10","10","2","Chưa đủ bằng chứng (đã quá 90 ngày)","2","quản lý; kế toán"')
    expect(csv.split('\r\n')).toHaveLength(4)
  })
})
