// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { NoteOwner, NotePatch, QuickNote, QuickNoteRepository } from '@/application/notes/QuickNoteService'
import type { DataProvenance } from '@/domain/shared/data-provenance'
import type { TriageState } from '@/domain/notes/quick-note-rules'
import { prisma } from '@/infrastructure/db/prisma.client'

type Row = {
  id: string
  content: string
  tags: string[]
  triage_state: TriageState
  linked_task_id: string | null
  data_status: DataProvenance
  created_at: Date
  updated_at: Date
}

const toNote = (r: Row): QuickNote => ({
  id: r.id, content: r.content, tags: r.tags, triageState: r.triage_state, linkedTaskId: r.linked_task_id, dataStatus: r.data_status,
  createdAt: r.created_at.toISOString(), updatedAt: r.updated_at.toISOString(),
})

/**
 * SQL only. Every statement names the whole owner (cooperative, user, role in use), so a note of anyone else is never read or changed.
 * No statement deletes, and none selects the content into a log line or an event.
 */
export class PostgresQuickNoteRepository implements QuickNoteRepository {
  async insert(owner: NoteOwner, note: { content: string; tags: string[]; dataStatus: DataProvenance }): Promise<QuickNote> {
    const rows = await prisma.$queryRaw<Row[]>`
      INSERT INTO platform.user_quick_notes (htx_code, owner_user_id, owner_role, content, tags, data_status)
      VALUES (${owner.htxCode}, ${owner.userId}, ${owner.role}, ${note.content}, ${note.tags}::text[], ${note.dataStatus})
      RETURNING id::text AS id, content, tags, triage_state, linked_task_id::text AS linked_task_id, data_status, created_at, updated_at
    `
    return toNote(rows[0])
  }

  async find(owner: NoteOwner, id: string): Promise<QuickNote | null> {
    const rows = await prisma.$queryRaw<Row[]>`
      SELECT id::text AS id, content, tags, triage_state, linked_task_id::text AS linked_task_id, data_status, created_at, updated_at
      FROM platform.user_quick_notes
      WHERE id = ${id}::uuid AND htx_code = ${owner.htxCode} AND owner_user_id = ${owner.userId} AND owner_role = ${owner.role}
    `
    return rows[0] ? toNote(rows[0]) : null
  }

  async list(owner: NoteOwner, filter: { state: TriageState | null; limit: number; offset: number }): Promise<QuickNote[]> {
    const rows = await prisma.$queryRaw<Row[]>`
      SELECT id::text AS id, content, tags, triage_state, linked_task_id::text AS linked_task_id, data_status, created_at, updated_at
      FROM platform.user_quick_notes
      WHERE htx_code = ${owner.htxCode} AND owner_user_id = ${owner.userId} AND owner_role = ${owner.role}
        AND (CASE WHEN ${filter.state}::text IS NULL THEN triage_state <> 'archived' ELSE triage_state = ${filter.state}::text END)
      ORDER BY updated_at DESC, id
      LIMIT ${filter.limit} OFFSET ${filter.offset}
    `
    return rows.map(toNote)
  }

  async update(owner: NoteOwner, id: string, patch: NotePatch): Promise<QuickNote | null> {
    const state = patch.triageState ?? null
    const rows = await prisma.$queryRaw<Row[]>`
      UPDATE platform.user_quick_notes
      SET content = coalesce(${patch.content ?? null}::text, content),
          tags = coalesce(${patch.tags ?? null}::text[], tags),
          triage_state = coalesce(${state}::text, triage_state),
          updated_at = now()
      WHERE id = ${id}::uuid AND htx_code = ${owner.htxCode} AND owner_user_id = ${owner.userId} AND owner_role = ${owner.role}
        AND (${state}::text IS NULL OR triage_state <> 'converted')
      RETURNING id::text AS id, content, tags, triage_state, linked_task_id::text AS linked_task_id, data_status, created_at, updated_at
    `
    return rows[0] ? toNote(rows[0]) : null
  }
}
