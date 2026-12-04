// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ValidationError } from '@/domain/errors'

export type RunExists = (htxCode: string, runId: string, agent?: string) => Promise<boolean>

/** A proposal's run must be one of this cooperative and, by agent name, one of the same agent (an agent cannot borrow another's run). */
export async function assertRunOfAgent(exists: RunExists, htxCode: string, runId: string, agent: string): Promise<void> {
  if (!(await exists(htxCode, runId))) throw new ValidationError('INVALID_RUN_ID')
  if (!(await exists(htxCode, runId, agent))) throw new ValidationError('RUN_AGENT_MISMATCH')
}
