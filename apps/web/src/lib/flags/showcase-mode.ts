// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

export const SHOWCASE_MODE_FLAG = 'DXOS_SHOWCASE_MODE' as const

/**
 * Enables the 3-lens Executive Showcase Studio (Full QĐ 1567 DTI + Reference TOPSIS <-> HPDI Full <-> 5-Pillar Vitality).
 * Explicitly defaults to false in production unless DXOS_SHOWCASE_MODE=1 or a demo stack flag is set.
 */
export function isShowcaseModeEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const explicit = (env.DXOS_SHOWCASE_MODE ?? '').trim().toLowerCase()
  if (explicit === '0' || explicit === 'false') {
    return false
  }
  if (explicit === '1' || explicit === 'true') {
    return true
  }
  const demoRealm = (env.DXOS_DEMO_REALM ?? '').trim().toLowerCase()
  const workspaceDemo = (env.DXOS_WORKSPACE_DEMO ?? '').trim().toLowerCase()
  return demoRealm === '1' || demoRealm === 'true' || workspaceDemo === '1' || workspaceDemo === 'true'
}
