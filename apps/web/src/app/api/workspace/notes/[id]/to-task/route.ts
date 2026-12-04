// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { noteToTaskBodySchema } from '@/application/notes/ConvertNoteToTaskUseCase'
import { convertNoteToTask } from '@/application/notes/note-to-task-services'
import { formatAssigneeRef } from '@/domain/agent/staff-assignee'
import { noteIdOf, noteOwner } from '@/lib/api/note-owner'
import { jsonBody } from '@/lib/api/route-helpers'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { requireQuickNotes } from '@/lib/flags/quick-notes'

export const dynamic = 'force-dynamic'

/**
 * "Chuyển thành việc": the note becomes a task for the person who owns it. The body is the confirmed title, priority, due day and "done when";
 * strict, so a body that names an assignee, a cooperative or a source is refused (400), never read. 201 when this request made the task,
 * 200 with the same task when the note was already converted.
 */
async function toTask(request: Request, context: unknown) {
  requireQuickNotes()
  const tenant = await requireTenant()
  const owner = noteOwner(tenant)
  const id = await noteIdOf(context)
  const body = noteToTaskBodySchema.parse(await jsonBody(request))
  const { created, task, note } = await convertNoteToTask().execute(tenant, owner, id, body)
  return NextResponse.json(
    {
      data: {
        task: {
          id: task.id,
          title_vi: task.titleVi,
          note_vi: task.noteVi,
          due_date: task.dueDate,
          priority: task.priority ?? null,
          status: task.status,
          assignee_ref: formatAssigneeRef(task.assigneeKind, task.assigneeRef),
          assignee_name: task.assigneeName,
          source_kind: task.sourceKind,
          data_status: task.dataStatus,
          created_at: task.createdAt.toISOString(),
        },
        note,
      },
    },
    { status: created ? 201 : 200 }
  )
}

export const POST = withErrorHandler(toTask)
