// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { DataProvenance } from '@/domain/shared/data-provenance'

/** Deployments that may show the demo. Anything else (missing, empty, production, staging, ...) means off. */
const DEMO_DEPLOYMENTS: readonly string[] = ['dev', 'demo']

/**
 * Workspace demo mode: sample windows, the demo accounts box and the "Chế độ trình diễn" band.
 * Needs BOTH DXOS_WORKSPACE_DEMO set to 1 or true AND DXOS_DEPLOYMENT set exactly to dev or demo (fail closed).
 * docker-compose.yml sets dev, docker-compose.release.yml sets production (a literal that wins over env_file),
 * docker-compose.demo.yml sets demo. Both are read at call time, never inlined at build time.
 */
export function isWorkspaceDemoEnabled(): boolean {
  const flag = (process.env.DXOS_WORKSPACE_DEMO ?? '').trim().toLowerCase()
  const deployment = process.env.DXOS_DEPLOYMENT ?? ''
  return (flag === '1' || flag === 'true') && DEMO_DEPLOYMENTS.includes(deployment)
}

/**
 * Workspace entity search (members, parcels and lots in the Spotlight). Off unless DXOS_WORKSPACE_ENTITY_SEARCH is 1 or true.
 * Read at call time on the server and passed down as a prop; the search route still applies its own gates.
 */
export function isWorkspaceEntitySearchEnabled(): boolean {
  const flag = (process.env.DXOS_WORKSPACE_ENTITY_SEARCH ?? '').trim().toLowerCase()
  return flag === '1' || flag === 'true'
}

/**
 * Provenance of measured Vitality data. real = records observed in this cooperative's tables on a production deployment
 * (DXOS_DEPLOYMENT is exactly "production"); anything else (dev, demo, staging, missing) may hold seeded data, so it is synthetic.
 */
export function measuredDataProvenance(): DataProvenance {
  return (process.env.DXOS_DEPLOYMENT ?? '') === 'production' ? 'real' : 'synthetic'
}
