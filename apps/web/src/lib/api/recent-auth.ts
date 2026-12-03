// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { auth } from '@/auth'
import { ReauthRequiredError } from '@/application/agent/autopilot/AutopilotService'

/** A money action needs a sign-in with credentials at most this old (PO answer 5: fifteen minutes). */
export const MONEY_REAUTH_MAX_AGE_SECONDS = 15 * 60

/** Off by default; read at call time, never inlined at build time. */
export function isMoneyStepUpEnabled(): boolean {
  const value = (process.env.DXOS_MONEY_STEP_UP ?? '').trim().toLowerCase()
  return value === '1' || value === 'true'
}

/** With the flag on, throws ReauthRequiredError unless the session's Keycloak `auth_time` is recent. Call it before any write. */
export async function requireRecentAuth(now: Date = new Date()): Promise<void> {
  if (!isMoneyStepUpEnabled()) return
  const authTime = (await auth())?.authTime
  if (authTime === undefined || now.getTime() / 1000 - authTime > MONEY_REAUTH_MAX_AGE_SECONDS) throw new ReauthRequiredError()
}
