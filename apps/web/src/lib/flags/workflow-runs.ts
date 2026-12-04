// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NotFoundError } from '@/domain/errors'

/**
 * The manager's view of the workflow run ledger and its triage (WP12-03). Read at call time; off unless "1" or "true".
 * Off, the five `/api/workflow-runs` routes answer 404 before any session or database read.
 */
export function isWorkflowRunsEnabled(): boolean {
  const value = (process.env.DXOS_WORKFLOW_RUNS ?? '').trim().toLowerCase()
  return value === '1' || value === 'true'
}

export function requireWorkflowRuns(): void {
  if (!isWorkflowRunsEnabled()) throw new NotFoundError('Không tìm thấy.')
}
