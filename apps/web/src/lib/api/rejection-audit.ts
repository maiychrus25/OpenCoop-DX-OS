// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { AUDITED_REFUSAL_CODES, buildRejectionDetails, rejectionOpOf } from '@/domain/audit/rejection'
import { logger } from '@/lib/logger'

export type RejectionRecorder = (err: { code: string }, status: number) => Promise<void>

function cloneOf(req: Request): Request | null {
  try {
    // Only JSON bodies are read (the ids live there); uploads and other bodies are never copied.
    const type = req.headers?.get?.('content-type') ?? ''
    return /\bjson\b/i.test(type) && typeof req.clone === 'function' ? req.clone() : null
  } catch {
    return null
  }
}

/**
 * Called by withErrorHandler before the handler runs, only with DXOS_REJECTION_AUDIT on. The body is read from a clone made
 * now (the handler consumes the original); the session is read only when a refusal happens, so the handler needs no new
 * parameter. The recorder never throws: a failed audit write must not change the refusal the caller gets, so it leaves one
 * log line (operation and code only). The write runs after the refused transaction has ended, on its own connection.
 */
export function startRejectionAudit(req: Request, context: unknown): RejectionRecorder {
  const copy = cloneOf(req)
  return async (err, status) => {
    if (!AUDITED_REFUSAL_CODES.has(err.code)) return
    let op = 'business.rejected'
    try {
      const pathname = new URL(req.url).pathname
      op = rejectionOpOf(pathname)
      const { auth } = await import('@/auth')
      const user = (await auth())?.user
      if (!user?.id || !user.role || !user.htxCode) return // no caller known, so no actor to record
      const segments = ((await (context as { params?: unknown } | undefined)?.params) ?? {}) as Record<string, unknown>
      const body = copy ? await copy.json().catch(() => null) : null
      const details = { ...buildRejectionDetails(pathname, err.code, status, segments, body), role: user.role }
      const { PrismaRejectionAuditRepository } = await import('@/infrastructure/db/audit/PrismaRejectionAuditRepository')
      await new PrismaRejectionAuditRepository().record({ op, actor: `user:${user.id}`, htxCode: user.htxCode, details })
    } catch {
      logger.warn('Rejection audit write failed', { op, code: err.code })
    }
  }
}
