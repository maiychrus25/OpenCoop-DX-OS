// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

/**
 * Read at call time; unset or any other value leaves the document lifecycle off (WP07-02). Off, every route, the chatbot, the
 * Telegram tool and the public certificate route behave as before this feature. It does not turn on DXOS_DOC_CLASSIFICATION.
 */
export function isDocLifecycleEnabled(): boolean {
  const value = (process.env.DXOS_DOC_LIFECYCLE ?? '').trim().toLowerCase()
  return value === '1' || value === 'true'
}
