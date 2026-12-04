/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { POLICY_VERSION } from '@/application/agent/policy'

// The rule files, in this order. A change to any of them changes the hash below; the version must then be bumped
// (evaluate-policy.ts) and the new pair added here, because autopilot runs only proposals stored under the current version.
const agentDir = path.resolve(__dirname, '../../../../application/agent')
const RULE_FILES = ['policy/evaluate-policy.ts', 'autopilot/eligibility.ts', 'policy/batch-eligibility.ts']
const PINNED: Record<string, string> = {
  'policy@1': 'fcf16701a5e6ba8e56aac0d33d8c9d236610d626c8b5d5b0f75e7a5c96a850b7',
}

describe('POLICY_VERSION', () => {
  it('is pinned to the hash of the rule files: a rule change without a version bump fails', () => {
    const hash = createHash('sha256')
    for (const file of RULE_FILES) hash.update(readFileSync(path.join(agentDir, file)))
    expect(PINNED[POLICY_VERSION]).toBeDefined()
    expect(hash.digest('hex')).toBe(PINNED[POLICY_VERSION])
  })
})
