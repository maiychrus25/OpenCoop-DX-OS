// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

/**
 * Read at call time; stays false until the product owner approves the HPDI-Mini self-assessment after the pilot gate
 * (WP02-03). While it is off no assessment route answers (404) and nothing is read or written.
 */
export function isHpdiAssessmentEnabled(): boolean {
  const value = (process.env.DXOS_HPDI_ASSESSMENT ?? '').trim().toLowerCase()
  return value === '1' || value === 'true'
}

/** `real` only on a production deployment; every other stack is `synthetic` (fail closed, as the Vitality demo rule). */
export function measuredDataProvenance(): 'real' | 'synthetic' {
  return process.env.DXOS_DEPLOYMENT === 'production' ? 'real' : 'synthetic'
}
