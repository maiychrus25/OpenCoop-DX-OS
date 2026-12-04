// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NotFoundError } from '@/domain/errors'

/**
 * Orphan tasks and bulk reassignment (WP05-02). Read at call time; off unless "1" or "true". Off, both routes answer 404 before
 * any session or database read. A bulk move clears the submission of every submitted task and moving them back does not restore it.
 */
export function isStaffTaskHandoverEnabled(): boolean {
  const value = (process.env.DXOS_STAFF_TASK_HANDOVER ?? '').trim().toLowerCase()
  return value === '1' || value === 'true'
}

export function requireStaffTaskHandover(): void {
  if (!isStaffTaskHandoverEnabled()) throw new NotFoundError('Không tìm thấy.')
}
