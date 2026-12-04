// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { requireCareStaff } from '@/lib/api/care-staff'
import { stepOwnerService } from '@/lib/api/staff-tasks'
import { withErrorHandler } from '@/lib/api/withErrorHandler'

/** The pilot steps with the accountable person and the backup set for this cooperative (null when none); managers only. */
async function listOwners() {
  const viewer = await requireCareStaff()
  return NextResponse.json({ steps: await stepOwnerService().list(viewer) })
}

export const GET = withErrorHandler(listOwners)
