// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireCareStaff } from '@/lib/api/care-staff'
import { stepOwnerService } from '@/lib/api/staff-tasks'
import { withErrorHandler } from '@/lib/api/withErrorHandler'

const bodySchema = z.object({ accountable_user_id: z.string().min(1).max(128), backup_user_id: z.string().min(1).max(128).nullable() }).strict()

/** Sets who is accountable for a step and who stands in; managers only, people of the caller's cooperative only. */
async function putOwner(request: Request, context: unknown) {
  const viewer = await requireCareStaff()
  const { params } = context as { params: Promise<{ stepCode: string }> | { stepCode: string } }
  const body = bodySchema.parse(await request.json().catch(() => null))
  const step = await stepOwnerService().set(viewer, (await params).stepCode, body.accountable_user_id, body.backup_user_id)
  return NextResponse.json({ step })
}

export const PUT = withErrorHandler(putOwner)
