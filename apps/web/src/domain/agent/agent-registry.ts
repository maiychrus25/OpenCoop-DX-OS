// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import registry from './agent-registry.json'
import { APP_AGENT_PATTERN } from './proposal'

/**
 * The registry of agents ("5 RÕ"): owner, profile version, role, retrieval scope and the kinds an agent may propose.
 * The data is JSON so the Python agent suite reads the same seed (platform/agent/tests/agent_registry_guard.py).
 * It lives in code, not in a table: an agent cannot edit its own profile, and a change is a reviewed pull request.
 * `retrievalScope` is declared and tested (each entry is an evidence loader); it is not enforced at runtime.
 */
export interface AgentProfile {
  agent: string
  owner: string
  profileVersion: number
  role: string
  retrievalScope: readonly string[]
  allowedKinds: readonly string[]
}

export const AGENT_REGISTRY: readonly AgentProfile[] = registry.agents

/** The profile of a built-in agent, or the synthesised one of a mini-app (`app:<id>` may propose `app.<id>.*` only). */
export function agentProfile(agent: string): AgentProfile | null {
  const found = AGENT_REGISTRY.find((profile) => profile.agent === agent)
  if (found) return found
  if (!APP_AGENT_PATTERN.test(agent)) return null
  const { owner, profileVersion, role } = registry.appAgent
  return { agent, owner, profileVersion, role, retrievalScope: [agent], allowedKinds: [`app.${agent.slice(4)}.*`] }
}

export const profileRef = (profile: AgentProfile): string => `${profile.agent}@${profile.profileVersion}`

/** Exact kind match, or the `app.<id>.` prefix for a mini-app's own agent. An unknown agent may propose nothing. */
export function mayPropose(agent: string, kind: string): boolean {
  const profile = agentProfile(agent)
  if (!profile) return false
  // A `.*` wildcard exists only on the synthesised profile of a mini-app; a built-in profile matches exact kinds.
  const isApp = profile.agent.startsWith('app:')
  return profile.allowedKinds.some((allowed) => (isApp && allowed.endsWith('.*') ? kind.startsWith(allowed.slice(0, -1)) : allowed === kind))
}
