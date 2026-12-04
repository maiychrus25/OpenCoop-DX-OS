/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { POLICY_VERSION } from '@/application/agent/policy'

// The rule files, in this order. A change to any of them changes the hash below; the version must then be bumped
// (evaluate-policy.ts) and the new pair added here, because autopilot runs only proposals stored under the current version.
// NOT covered by the hash: the defence block in DecideProposalUseCase (risk, money, food safety, autonomy), the action flags (`money`, `foodSafety`, `risk`, `autonomy`) and SETTING_KEYS.
// A change there needs the version bumped by hand.
const agentDir = path.resolve(__dirname, '../../../../application/agent')
const RULE_FILES = [
  'policy/evaluate-policy.ts', 'autopilot/eligibility.ts', 'policy/batch-eligibility.ts',
  'policy/emergency-self-approval.ts', 'policy/demo-self-approval.ts', 'policy/types.ts',
]
const PINNED: Record<string, string> = {
  'policy@1': '7742c430e5b7114d587b57a2c6ea8d00d9ffda905d6847be3adb7a005225ac7d',
}

describe('POLICY_VERSION', () => {
  it('is pinned to the hash of the rule files: a rule change without a version bump fails', () => {
    const hash = createHash('sha256')
    for (const file of RULE_FILES) hash.update(readFileSync(path.join(agentDir, file)))
    expect(PINNED[POLICY_VERSION]).toBeDefined()
    expect(hash.digest('hex')).toBe(PINNED[POLICY_VERSION])
  })
})
