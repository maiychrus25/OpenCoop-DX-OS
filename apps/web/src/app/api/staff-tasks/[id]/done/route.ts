// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { requireCareStaff } from '@/lib/api/care-staff'
import { staffTaskService, taskIdOf } from '@/lib/api/staff-tasks'
import { z } from 'zod'
import { isStaffTaskHandoverEnabled } from '@/lib/flags/staff-task-handover'
import { withErrorHandler } from '@/lib/api/withErrorHandler'

// The column holds 300 characters at most. Required only while DXOS_STAFF_TASK_HANDOVER is on (WP05-04); off, the body is never read.
const outcomeSchema = z.object({ outcome_vi: z.string().trim().min(1).max(300) })

async function post(request: Request, context: unknown) {
  const viewer = await requireCareStaff({ accountant: true })
  const outcome = isStaffTaskHandoverEnabled() ? outcomeSchema.parse(await request.json().catch(() => null)).outcome_vi : undefined
  const task = await staffTaskService().act(viewer, await taskIdOf(context), 'done', outcome)
  return NextResponse.json({ task })
}

export const POST = withErrorHandler(post)
