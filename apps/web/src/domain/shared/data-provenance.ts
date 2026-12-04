// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

/** Provenance classification required by PO Principle 9 across metrics, AI proposals, and workflow state. */
export type DataProvenance = 'real' | 'synthetic' | 'insufficient_evidence'

export const DATA_PROVENANCE_VALUES: readonly DataProvenance[] = [
  'real',
  'synthetic',
  'insufficient_evidence',
] as const

export const DATA_PROVENANCE_LABELS_VI: Record<DataProvenance, string> = {
  real: 'Dữ liệu thực tế',
  synthetic: 'Dữ liệu tổng hợp (mô phỏng)',
  insufficient_evidence: 'Chưa đủ bằng chứng',
}

/** True only when the provenance represents authoritative observed production/pilot data. */
export function isAuthoritativeRealData(p: DataProvenance): boolean {
  return p === 'real'
}

/** Type guard for validating untrusted or serialized provenance values. */
export function isDataProvenance(value: unknown): value is DataProvenance {
  return (
    typeof value === 'string' &&
    (value === 'real' || value === 'synthetic' || value === 'insufficient_evidence')
  )
}

/** What a stored row says about itself: a demo installation is synthetic whatever the row says; a row with no value is insufficient evidence. */
export function rowProvenance(demo: boolean, stored: DataProvenance | null | undefined): DataProvenance {
  return demo ? 'synthetic' : (stored ?? 'insufficient_evidence')
}
