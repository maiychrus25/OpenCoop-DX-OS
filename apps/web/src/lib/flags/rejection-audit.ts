// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

/**
 * Read at call time; off by default. While it is off a refused business action writes nothing and costs no extra query.
 * On, a refusal with one of the audited codes leaves one minimal audit event (WP13-02).
 */
export function isRejectionAuditEnabled(): boolean {
  const value = (process.env.DXOS_REJECTION_AUDIT ?? '').trim().toLowerCase()
  return value === '1' || value === 'true'
}
