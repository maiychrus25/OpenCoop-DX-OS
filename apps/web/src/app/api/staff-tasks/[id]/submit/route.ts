// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireCareStaff } from '@/lib/api/care-staff'
import { staffTaskService, taskIdOf } from '@/lib/api/staff-tasks'
import { withErrorHandler } from '@/lib/api/withErrorHandler'

const bodySchema = z.object({ outcome_vi: z.string().trim().max(300).optional() }).strict()

/** The assignee hands the task over for acceptance with the result of the check (`outcome_vi`, required: 422 without). */
async function post(request: Request, context: unknown) {
  const viewer = await requireCareStaff({ accountant: true })
  const body = bodySchema.parse((await request.json().catch(() => ({}))) ?? {})
  const task = await staffTaskService().submit(viewer, await taskIdOf(context), body.outcome_vi)
  return NextResponse.json({ task })
}

export const POST = withErrorHandler(post)
