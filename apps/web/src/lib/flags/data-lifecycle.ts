// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

/**
 * Read at call time; stays false until data classification, statutory retention
 * schedules, and Legal Hold sign-off are complete (PO Item 17).
 */
export function isDataLifecycleEnabled(): boolean {
  const value = (process.env.DXOS_DATA_LIFECYCLE ?? '').trim().toLowerCase()
  return value === '1' || value === 'true'
}
