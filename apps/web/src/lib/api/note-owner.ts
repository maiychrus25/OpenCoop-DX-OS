// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { z } from 'zod'
import type { NoteOwner } from '@/application/notes/QuickNoteService'
import { NotFoundError } from '@/domain/errors'
import { QUICK_NOTE_ROLES, type QuickNoteRole } from '@/domain/notes/quick-note-rules'
import { requireRole } from '@/lib/api/route-helpers'
import type { Tenant } from '@/lib/api/tenant'

/** The owner of the notes a request may touch: cooperative, user and role in use all come from the session. A farmer gets the usual 403. */
export function noteOwner(tenant: Tenant): NoteOwner {
  requireRole(tenant, ...QUICK_NOTE_ROLES)
  return { htxCode: tenant.htxCode, userId: tenant.userId, role: tenant.role as QuickNoteRole }
}

const noteIdSchema = z.string().uuid()

/** The `[id]` of a note route. A malformed id is a note that does not exist (404), like a note of someone else. */
export async function noteIdOf(context: unknown): Promise<string> {
  const { params } = context as { params: Promise<{ id: string }> | { id: string } }
  const parsed = noteIdSchema.safeParse((await params).id)
  if (!parsed.success) throw new NotFoundError('Không tìm thấy ghi chú.')
  return parsed.data
}
