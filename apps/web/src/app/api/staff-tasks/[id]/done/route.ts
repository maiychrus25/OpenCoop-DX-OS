// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { requireCareStaff } from '@/lib/api/care-staff'
import { staffTaskService, taskIdOf } from '@/lib/api/staff-tasks'
import { isStaffTaskHandoverEnabled } from '@/lib/flags/staff-task-handover'
import { withErrorHandler } from '@/lib/api/withErrorHandler'

// Required only while DXOS_STAFF_TASK_HANDOVER is on (WP05-04); off, the body is never read. The service checks the text after the task, its
// owner and the acceptance rule, so those answers (404, 403, 403 ACCEPTANCE_REQUIRED) come before a missing outcome.
async function post(request: Request, context: unknown) {
  const viewer = await requireCareStaff({ accountant: true })
  let outcome: { text: string | undefined } | undefined
  if (isStaffTaskHandoverEnabled()) {
    const body: unknown = await request.json().catch(() => null)
    const text = (body as { outcome_vi?: unknown } | null)?.outcome_vi
    outcome = { text: typeof text === 'string' ? text : undefined }
  }
  const task = await staffTaskService().act(viewer, await taskIdOf(context), 'done', outcome)
  return NextResponse.json({ task })
}

export const POST = withErrorHandler(post)
