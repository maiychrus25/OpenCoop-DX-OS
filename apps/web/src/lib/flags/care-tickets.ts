// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

/**
 * Care tickets (WP09-02). Read at call time; off unless "1" or "true". Off, no ticket row is written, closing a conversation needs no
 * evidence and every care route answers as before (the conversation detail says `ticket: null`).
 */
export function isCareTicketsEnabled(): boolean {
  const value = (process.env.DXOS_CARE_TICKETS ?? '').trim().toLowerCase()
  return value === '1' || value === 'true'
}
