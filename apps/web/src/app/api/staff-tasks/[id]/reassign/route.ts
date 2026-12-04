// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireCareStaff } from '@/lib/api/care-staff'
import { staffTaskService, taskIdOf } from '@/lib/api/staff-tasks'
import { HANDOVER_REASON_CODES } from '@/domain/agent/ports/StaffTaskRepository'
import { isStaffTaskHandoverEnabled } from '@/lib/flags/staff-task-handover'
import { withErrorHandler } from '@/lib/api/withErrorHandler'

const bodySchema = z.object({ assignee_ref: z.string().min(1).max(200) })
// With DXOS_STAFF_TASK_HANDOVER on, a handover also needs its reason from the fixed list (WP05-04); off, the body is read as it always was.
const bodyWithReasonSchema = bodySchema.extend({ reason_code: z.enum(HANDOVER_REASON_CODES) })

async function post(request: Request, context: unknown) {
  const viewer = await requireCareStaff()
  const raw = await request.json().catch(() => null)
  const body = isStaffTaskHandoverEnabled() ? bodyWithReasonSchema.parse(raw) : { ...bodySchema.parse(raw), reason_code: undefined }
  const task = await staffTaskService().reassign(viewer, await taskIdOf(context), body.assignee_ref, body.reason_code)
  return NextResponse.json({ task })
}

export const POST = withErrorHandler(post)
