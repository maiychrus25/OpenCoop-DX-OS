// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

/** The composite vitality score is published only when DXOS_VITALITY_COMPOSITE is "1" or "true" (default off). Read at call time. */
export function isVitalityCompositeEnabled(): boolean {
  const value = (process.env.DXOS_VITALITY_COMPOSITE ?? '').trim().toLowerCase()
  return value === '1' || value === 'true'
}
