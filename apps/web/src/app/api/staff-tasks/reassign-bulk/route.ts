// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireCareStaff } from '@/lib/api/care-staff'
import { staffTaskService } from '@/lib/api/staff-tasks'
import { withErrorHandler } from '@/lib/api/withErrorHandler'

const bodySchema = z.object({ from_ref: z.string().min(1).max(200), to_ref: z.string().min(1).max(200) }).strict()

/** Gives every not-done task of one person to another in one transaction (managers only); the answer lists the tasks moved and those left behind with the reason. */
async function post(request: Request) {
  const viewer = await requireCareStaff()
  const body = bodySchema.parse(await request.json().catch(() => null))
  return NextResponse.json(await staffTaskService().reassignBulk(viewer, body.from_ref, body.to_ref))
}

export const POST = withErrorHandler(post)
