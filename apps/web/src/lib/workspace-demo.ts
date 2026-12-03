// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

/**
 * Workspace demo mode: sample windows, the demo accounts box and the "Chế độ trình diễn" band.
 * Off unless DXOS_WORKSPACE_DEMO is "1" or "true". Read at call time, never inlined at build time.
 * A production deployment (DXOS_DEPLOYMENT=production, set literally by docker-compose.release.yml) ignores the flag
 * even when it is set, so the switch cannot expose sample data next to real data.
 */
export function isWorkspaceDemoEnabled(): boolean {
  if ((process.env.DXOS_DEPLOYMENT ?? '').trim().toLowerCase() === 'production') return false
  const value = (process.env.DXOS_WORKSPACE_DEMO ?? '').trim().toLowerCase()
  return value === '1' || value === 'true'
}
