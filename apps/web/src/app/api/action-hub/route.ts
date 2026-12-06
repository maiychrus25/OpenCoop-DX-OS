// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { actionHubUseCase } from '@/lib/api/action-hub'
import { requireRole } from '@/lib/api/route-helpers'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { requireActionHub } from '@/lib/flags/action-hub'
import { ValidationError } from '@/domain/errors'

export const dynamic = 'force-dynamic'

/**
 * The role home (DXOS_ACTION_HUB, off by default): the caller's tasks, acceptances, proposals, care tickets at risk and board alerts,
 * the top three of them, and up to four KPI cards. Read only. The cooperative and the user come from the session; no query key is accepted.
 */
async function getActionHub(request: Request) {
  // The switch is checked before the session, so with it off the route is the same 404 for everyone.
  requireActionHub()
  const tenant = await requireTenant()
  requireRole(tenant, 'manager', 'officer', 'accountant')
  const keys = Array.from(new URL(request.url).searchParams.keys())
  if (keys.length > 0) throw new ValidationError(`Tham số không hợp lệ: ${keys[0]}.`)
  const caller = { userId: tenant.userId, role: tenant.role as 'manager' | 'officer' | 'accountant', htxCode: tenant.htxCode, htxProfileId: tenant.htxProfileId, enabledPacks: tenant.enabledPacks }
  return NextResponse.json({ data: await actionHubUseCase().execute(caller, new Date()) })
}

export const GET = withErrorHandler(getActionHub)
