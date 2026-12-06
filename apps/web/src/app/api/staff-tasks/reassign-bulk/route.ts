// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireCareStaff } from '@/lib/api/care-staff'
import { staffTaskService } from '@/lib/api/staff-tasks'
import { ForbiddenError } from '@/domain/errors'
import { HANDOVER_REASON_CODES } from '@/domain/agent/ports/StaffTaskRepository'
import { requireStaffTaskHandover } from '@/lib/flags/staff-task-handover'
import { withErrorHandler } from '@/lib/api/withErrorHandler'

const bodySchema = z.object({ from_ref: z.string().min(1).max(200), to_ref: z.string().min(1).max(200), reason_code: z.enum(HANDOVER_REASON_CODES) }).strict()

/** Gives every not-done task of one person to another in one transaction (managers only); the answer lists the tasks moved and those left behind with the reason. */
async function post(request: Request) {
  requireStaffTaskHandover()
  const viewer = await requireCareStaff()
  // The role comes before the body: a caller who may not do this learns nothing about the shape of the request.
  if (viewer.role !== 'manager') throw new ForbiddenError('Chỉ trưởng HTX giao lại được việc.')
  const body = bodySchema.parse(await request.json().catch(() => null))
  return NextResponse.json(await staffTaskService().reassignBulk(viewer, body.from_ref, body.to_ref, body.reason_code))
}

export const POST = withErrorHandler(post)
