/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import {
  DATA_PROVENANCE_LABELS_VI,
  DATA_PROVENANCE_VALUES,
  isAuthoritativeRealData,
  isDataProvenance,
  type DataProvenance,
} from '@/domain/shared/data-provenance'

describe('DataProvenance', () => {
  test('only "real" is authoritative real data', () => {
    expect(isAuthoritativeRealData('real')).toBe(true)
    expect(isAuthoritativeRealData('synthetic')).toBe(false)
    expect(isAuthoritativeRealData('insufficient_evidence')).toBe(false)
  })

  test('isDataProvenance validates allowed union values strictly', () => {
    for (const value of DATA_PROVENANCE_VALUES) {
      expect(isDataProvenance(value)).toBe(true)
    }
    for (const invalid of [null, undefined, '', 'REAL', 'fake', 'demo', 0, 123, true, {}, []]) {
      expect(isDataProvenance(invalid)).toBe(false)
    }
  })

  test('provides explicit Vietnamese labels for every provenance kind', () => {
    const expected: Record<DataProvenance, string> = {
      real: 'Dữ liệu thực tế',
      synthetic: 'Dữ liệu tổng hợp (mô phỏng)',
      insufficient_evidence: 'Chưa đủ bằng chứng',
    }
    expect(DATA_PROVENANCE_LABELS_VI).toEqual(expected)
  })
})
