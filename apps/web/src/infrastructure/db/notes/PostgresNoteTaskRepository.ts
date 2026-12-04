// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NOTE_TASK_SOURCE_KIND, noteSourceId, type TaskPriority } from '@/domain/notes/note-to-task'
import { prisma } from '@/infrastructure/db/prisma.client'

export interface NoteTaskInput {
  htxCode: string
  userId: string
  role: string
  noteId: string
  proposalId: string
  titleVi: string
  /** The "done when" sentence: stored in the task's `note_vi`. */
  doneWhenVi: string
  priority: TaskPriority
  dueDate: string
  assigneeName: string
}

/**
 * `created`: a task row was written. `linked`: the task of this note already existed and the note was not linked to it yet (a retry), so only
 * the link was written. `already_converted` / `note_missing` / `note_archived`: nothing was written.
 */
export type NoteTaskOutcome =
  | { outcome: 'created' | 'linked'; taskId: string }
  | { outcome: 'already_converted'; taskId: string }
  | { outcome: 'note_missing' }
  | { outcome: 'note_archived' }

/**
 * The task insert and the note update of one conversion, in ONE transaction, after the note row is locked: two requests for one note take
 * turns, and a failure between the two statements rolls both back. The unique index on (htx_code, source_kind, source_id) stays the last line.
 * Every statement names the whole owner of the note, so a note of anyone else is the same as a missing one. The note's content is never read.
 */
export class PostgresNoteTaskRepository {
  async createFromNote(input: NoteTaskInput): Promise<NoteTaskOutcome> {
    const sourceId = noteSourceId(input.noteId)
    return prisma.$transaction(async (tx) => {
      // The person is the actor of the audit rows this transaction writes (the task and the note).
      await tx.$executeRaw`SELECT set_config('dxos.actor', ${`user:${input.userId}`}, true)`
      const notes = await tx.$queryRaw<{ triage_state: string; linked_task_id: string | null; data_status: string }[]>`
        SELECT triage_state, linked_task_id::text AS linked_task_id, data_status FROM platform.user_quick_notes
        WHERE id = ${input.noteId}::uuid AND htx_code = ${input.htxCode} AND owner_user_id = ${input.userId} AND owner_role = ${input.role}
        FOR UPDATE
      `
      const note = notes[0]
      if (!note) return { outcome: 'note_missing' }
      if (note.triage_state === 'converted' && note.linked_task_id) return { outcome: 'already_converted', taskId: note.linked_task_id }
      if (note.triage_state === 'archived') return { outcome: 'note_archived' }

      const inserted = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO platform.staff_tasks (htx_code, title_vi, note_vi, due_date, assignee_kind, assignee_ref, assignee_name,
                                          source_kind, source_id, proposal_id, needs_acceptance, data_status, priority)
        VALUES (${input.htxCode}, ${input.titleVi}, ${input.doneWhenVi}, ${input.dueDate}::date, 'user', ${input.userId}, left(${input.assigneeName}, 80),
                ${NOTE_TASK_SOURCE_KIND}, ${sourceId}, ${input.proposalId}::uuid, false, ${note.data_status}, ${input.priority})
        -- only the task of this note may be swallowed; a clash on any other constraint (the proposal id, a check) raises
        ON CONFLICT (htx_code, source_kind, source_id) WHERE source_id IS NOT NULL DO NOTHING
        RETURNING id::text AS id
      `
      let taskId = inserted[0]?.id
      if (!taskId) {
        // The task of this note exists already (a retry whose note was not linked): link it, write nothing else.
        const existing = await tx.$queryRaw<{ id: string }[]>`
          SELECT id::text AS id FROM platform.staff_tasks WHERE htx_code = ${input.htxCode} AND source_kind = ${NOTE_TASK_SOURCE_KIND} AND source_id = ${sourceId}
        `
        taskId = existing[0]?.id
        if (!taskId) throw new Error('note-to-task: the insert wrote nothing and no task of the note exists')
      }
      await tx.$executeRaw`
        UPDATE platform.user_quick_notes SET triage_state = 'converted', linked_task_id = ${taskId}::uuid, updated_at = now()
        WHERE id = ${input.noteId}::uuid AND htx_code = ${input.htxCode} AND owner_user_id = ${input.userId} AND owner_role = ${input.role}
      `
      return { outcome: inserted[0] ? 'created' : 'linked', taskId }
    })
  }
}
