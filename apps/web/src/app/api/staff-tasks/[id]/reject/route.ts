// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireCareStaff } from '@/lib/api/care-staff'
import { staffTaskService, taskIdOf } from '@/lib/api/staff-tasks'
import { withErrorHandler } from '@/lib/api/withErrorHandler'

const bodySchema = z.object({ reason_vi: z.string().trim().min(1).max(300) }).strict()

async function post(request: Request, context: unknown) {
  const viewer = await requireCareStaff()
  const body = bodySchema.parse(await request.json().catch(() => null))
  const task = await staffTaskService().reject(viewer, await taskIdOf(context), body.reason_vi)
  return NextResponse.json({ task })
}

export const POST = withErrorHandler(post)
