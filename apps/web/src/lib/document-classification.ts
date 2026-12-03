// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

/** Read at call time; an unset flag leaves classification enforcement off. */
export function isDocumentClassificationEnabled(): boolean {
  const value = (process.env.DXOS_DOC_CLASSIFICATION ?? '').trim().toLowerCase()
  return value === '1' || value === 'true'
}
