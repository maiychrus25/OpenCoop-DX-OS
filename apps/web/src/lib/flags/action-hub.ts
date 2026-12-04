// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NotFoundError } from '@/domain/errors'

/** Action Hub (WP08-02), the role home read. Read at call time; off unless "1" or "true". Off, GET /api/action-hub answers 404 before any session is read. */
export function isActionHubEnabled(): boolean {
  const value = (process.env.DXOS_ACTION_HUB ?? '').trim().toLowerCase()
  return value === '1' || value === 'true'
}

export function requireActionHub(): void {
  if (!isActionHubEnabled()) throw new NotFoundError('Không tìm thấy.')
}
