// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

/**
 * Read at call time; stays false until the product owner approves the dual-run reconciliation report (PO decision
 * 2026-12-04, item 11). While it is off nothing writes a metric observation and nothing compares a registry number with
 * today's board number. The registry never feeds the Dashboard or A10, on or off.
 */
export function isMetricShadowEnabled(): boolean {
  const value = (process.env.DXOS_METRIC_SHADOW ?? '').trim().toLowerCase()
  return value === '1' || value === 'true'
}
