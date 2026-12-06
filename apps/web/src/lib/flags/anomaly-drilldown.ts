// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

/** Read at call time; off unless "1" or "true". With it off GET /api/anomaly/drilldown answers 404 before the session is read. */
export function isAnomalyDrilldownEnabled(): boolean {
  const value = (process.env.DXOS_ANOMALY_DRILLDOWN ?? '').trim().toLowerCase()
  return value === '1' || value === 'true'
}
