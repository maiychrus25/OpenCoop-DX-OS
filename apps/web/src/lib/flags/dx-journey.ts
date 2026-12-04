// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NotFoundError } from '@/domain/errors'

/** DX Journey (WP10-02). Read at call time; off unless "1" or "true". Off, both /api/dx-journey handlers answer 404. */
export function isDxJourneyEnabled(): boolean {
  const value = (process.env.DXOS_DX_JOURNEY ?? '').trim().toLowerCase()
  return value === '1' || value === 'true'
}

/** 404 before any session or database read while the switch is off. */
export function requireDxJourney(): void {
  if (!isDxJourneyEnabled()) throw new NotFoundError('Không tìm thấy.')
}
