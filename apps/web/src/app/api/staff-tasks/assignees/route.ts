// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireCareStaff } from '@/lib/api/care-staff'
import { staffTaskService } from '@/lib/api/staff-tasks'
import { withErrorHandler } from '@/lib/api/withErrorHandler'

/** The valid targets of a reassign (managers only); with `?task_id=` the targets of that task (a pilot step task goes to the role of its step); 503 while Keycloak cannot be asked. */
async function listAssignees(request: Request) {
  const viewer = await requireCareStaff()
  const taskId = new URL(request.url).searchParams.get('task_id')
  const parsed = taskId === null ? undefined : z.string().uuid().parse(taskId)
  return NextResponse.json({ assignees: await staffTaskService().assignees(viewer, parsed) })
}

export const GET = withErrorHandler(listAssignees)
