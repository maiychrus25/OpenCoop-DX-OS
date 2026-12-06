// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

/**
 * The sample SOP link on My Work and the sample SOP page (WP06-03, ruling 73). Read at call time; off unless "1" or "true". Off, the page
 * is not found and My Work shows no link.
 */
export function isSopLinkEnabled(): boolean {
  const value = (process.env.DXOS_SOP_LINK ?? '').trim().toLowerCase()
  return value === '1' || value === 'true'
}
