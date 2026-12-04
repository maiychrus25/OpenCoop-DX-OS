// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NotFoundError } from '@/domain/errors'

/** Personal quick notes (WP06-02). Read at call time; off unless "1" or "true". Off, the four /api/workspace/notes handlers answer 404. */
export function isQuickNotesEnabled(): boolean {
  const value = (process.env.DXOS_QUICK_NOTES ?? '').trim().toLowerCase()
  return value === '1' || value === 'true'
}

/** 404 before any session or database read while the switch is off. */
export function requireQuickNotes(): void {
  if (!isQuickNotesEnabled()) throw new NotFoundError('Không tìm thấy.')
}
