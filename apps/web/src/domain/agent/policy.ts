// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

export type PolicyRule = 'rbac' | 'food_safety' | 'money' | 'bounds' | 'plugin_checks' | 'self_approval'
export type PolicyOutcome = 'allow' | 'require_human' | 'block'

export interface PolicyVerdict {
  rule: PolicyRule
  outcome: PolicyOutcome
  reason_vi: string
}

/** What a proposal row keeps of its creation-time evaluation; `digest` hashes `verdicts` only. */
export interface StoredPolicy {
  verdicts: PolicyVerdict[]
  evaluated_at: string
  digest: string
  /** The rule set that judged it (`POLICY_VERSION`); a row from before Wave 5 has none, and autopilot never runs it. */
  policy_version?: string
}

export interface PolicyReason {
  rule: PolicyRule
  reason_vi: string
}
