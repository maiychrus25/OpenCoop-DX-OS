/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import fs from 'node:fs'
import path from 'node:path'
import { OTP_ROLES } from '@/lib/auth/roles'

// The roles the realm's browser flow asks for a one-time code are the ones whose conditional-user-role has negate=false in an "OTP required" sub-flow.
const REALMS = ['docker/keycloak/realm-agrimarket.json', 'docker/keycloak/production/realm-agrimarket.json']

function realmOtpRoles(file: string): string[] {
  const realm = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../../../', file), 'utf-8'))
  const configs: Record<string, { condUserRole: string; negate: string }> = Object.fromEntries(realm.authenticatorConfig.map((c: { alias: string; config: never }) => [c.alias, c.config]))
  const roles: string[] = []
  for (const flow of realm.authenticationFlows.filter((f: { alias: string }) => f.alias.startsWith('Browser - OTP required for '))) {
    for (const execution of flow.authenticationExecutions) {
      const config = configs[execution.authenticatorConfig]
      if (execution.authenticator === 'conditional-user-role' && config?.negate === 'false') roles.push(config.condUserRole)
    }
  }
  return roles.sort()
}

describe('OTP_ROLES against the realm', () => {
  test.each(REALMS)('%s asks exactly the roles of OTP_ROLES for a one-time code', (file) => {
    expect(realmOtpRoles(file)).toEqual([...OTP_ROLES].sort())
  })
})
