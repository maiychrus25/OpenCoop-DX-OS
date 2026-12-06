// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { requireCareStaff } from '@/lib/api/care-staff'
import { staffTaskService } from '@/lib/api/staff-tasks'
import { requireStaffTaskHandover } from '@/lib/flags/staff-task-handover'
import { withErrorHandler } from '@/lib/api/withErrorHandler'

export const dynamic = 'force-dynamic'

/** Tasks nobody can move (managers only): the assignee left the cooperative, or the task waits for an acceptance nobody can give. 503 while Keycloak cannot be asked. */
async function listOrphans() {
  requireStaffTaskHandover()
  const viewer = await requireCareStaff()
  return NextResponse.json({ orphans: await staffTaskService().orphans(viewer) })
}

export const GET = withErrorHandler(listOrphans)
