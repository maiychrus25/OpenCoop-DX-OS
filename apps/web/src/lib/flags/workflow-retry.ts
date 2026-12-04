// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NotFoundError } from '@/domain/errors'

/**
 * The core-side retry of failed, limited and stalled workflow-core runs (WP12-02). Read at call time; off unless "1" or "true".
 * Off, the retry route answers 404 before any token or database read and the agent's 5-minute call does nothing.
 */
export function isWorkflowRetryEnabled(): boolean {
  const value = (process.env.DXOS_WORKFLOW_RETRY ?? '').trim().toLowerCase()
  return value === '1' || value === 'true'
}

export function requireWorkflowRetry(): void {
  if (!isWorkflowRetryEnabled()) throw new NotFoundError('Không tìm thấy.')
}
