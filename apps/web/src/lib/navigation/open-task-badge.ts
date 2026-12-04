// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { PostgresStaffTaskRepository } from '@/infrastructure/db/agent/PostgresStaffTaskRepository'
import { logger } from '@/lib/logger'

/**
 * The viewer's own open tasks for the menu badge. A failure only costs the badge: the shell must still render.
 * `answered` is false when the count is unknown (no HTX, no user, or the query failed), so the shell never reads it as zero.
 */
export async function openTaskBadge(
  htxCode: string | null | undefined,
  userId: string | undefined,
): Promise<{ count: number; answered: boolean }> {
  if (!htxCode || !userId) return { count: 0, answered: false }
  try {
    return { count: await new PostgresStaffTaskRepository().openCountForUser(htxCode, userId), answered: true }
  } catch (error) {
    logger.error('Open task badge failed', { error: error instanceof Error ? error.message : String(error) })
    return { count: 0, answered: false }
  }
}
