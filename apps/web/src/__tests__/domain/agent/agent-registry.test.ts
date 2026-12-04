/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ACTION_CATALOG } from '@/application/agent/action-catalog'
import { EVIDENCE_LOADERS } from '@/application/agent/actions/journal-evidence'
import { AGENT_REGISTRY, agentProfile, mayPropose, profileRef } from '@/domain/agent/agent-registry'
import { KNOWN_AGENTS } from '@/domain/agent/proposal'

// Table 1.1 of the Wave 5 Lane 3 plan, checked against the code that creates origin 'agent' proposals.
const SEED: Record<string, string[]> = {
  'journal-review': ['journal.approve', 'journal.reject'],
  'field-watch': ['notification.households', 'notification.internal'],
  'disease-watch': ['disease.inspection', 'notification.households'],
  'harvest-ready': ['harvest.approve'],
  bulletin: ['bulletin.publish'],
  'staff-tasks': ['staff.task.create'],
  'cross-check': ['notification.internal'],
  improvement: ['agent.settings.update', 'improvement.adopt'],
  strategy: ['strategy.adopt'],
  'app-builder': ['app.spec.approve', 'miniapp.install', 'app.custom-books.book.create'],
  assistant: [],
  'daily-campaign': [],
  customer_care: [],
  'session-summarizer': [],
}

describe('agent registry', () => {
  it('seeds exactly the kinds each agent creates today', () => {
    const seeded = Object.fromEntries(AGENT_REGISTRY.map((profile) => [profile.agent, [...profile.allowedKinds]]))
    expect(seeded).toEqual(SEED)
  })

  it('has a profile for every known agent and none for a name that is not one', () => {
    for (const name of KNOWN_AGENTS) expect(agentProfile(name)).not.toBeNull()
    expect(AGENT_REGISTRY.map((profile) => profile.agent).sort()).toEqual([...KNOWN_AGENTS].sort())
  })

  it('names an owner, a version and a role on every profile', () => {
    for (const profile of AGENT_REGISTRY) {
      expect(profile.owner).toBe('ai_lead')
      expect(profile.profileVersion).toBe(1)
      expect(profile.role.length).toBeGreaterThan(0)
      expect(profileRef(profile)).toBe(`${profile.agent}@1`)
    }
  })

  it('allows only kinds that exist and accept an agent as origin', () => {
    for (const profile of AGENT_REGISTRY) {
      for (const kind of profile.allowedKinds) {
        // The custom books action is an app action, registered when the app is installed, not in the built-in catalog.
        if (kind === 'app.custom-books.book.create') continue
        expect(ACTION_CATALOG[kind]).toBeDefined()
        expect(ACTION_CATALOG[kind].origins).toContain('agent')
      }
    }
  })

  it('declares a retrieval scope of real evidence loaders', () => {
    for (const profile of AGENT_REGISTRY) {
      for (const table of profile.retrievalScope) expect(Object.keys(EVIDENCE_LOADERS)).toContain(table)
    }
  })

  it('no built-in profile grants a wildcard kind', () => {
    expect(AGENT_REGISTRY.flatMap((profile) => profile.allowedKinds).filter((kind) => kind.endsWith('.*'))).toEqual([])
  })

  it('never lists a kind nothing creates (miniapp.remove stays out)', () => {
    expect(AGENT_REGISTRY.flatMap((profile) => profile.allowedKinds)).not.toContain('miniapp.remove')
  })

  it('lets an agent propose its own kinds and nothing else', () => {
    expect(mayPropose('bulletin', 'bulletin.publish')).toBe(true)
    expect(mayPropose('bulletin', 'miniapp.install')).toBe(false)
    expect(mayPropose('journal-review', 'harvest.approve')).toBe(false)
    expect(mayPropose('assistant', 'journal.approve')).toBe(false)
    expect(mayPropose('nobody', 'journal.approve')).toBe(false)
  })

  it('synthesises a mini-app profile that may propose only its own actions', () => {
    expect(agentProfile('app:a')).toMatchObject({ owner: 'app_publisher', allowedKinds: ['app.a.*'] })
    expect(mayPropose('app:a', 'app.a.restock')).toBe(true)
    expect(mayPropose('app:a', 'app.b.x')).toBe(false)
    expect(mayPropose('app:a', 'app.ab.x')).toBe(false)
    expect(mayPropose('app:a', 'journal.approve')).toBe(false)
    expect(agentProfile('app:Bad Id')).toBeNull()
  })
})
