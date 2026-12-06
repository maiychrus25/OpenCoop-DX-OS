// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { isApproverRole } from '@/application/agent/action-catalog'
import { isVitalityUnavailable } from '@/domain/vitality/organization-vitality'
import { loadOrganizationVitality } from '@/infrastructure/db/vitality/vitality-services'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'

async function getVitality() {
  const session = await auth()
  if (!session?.user) {
    return NextResponse.json({ error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } }, { status: 401 })
  }
  const tenant = await requireTenant()
  if (!isApproverRole(tenant.role)) {
    return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'Forbidden' } }, { status: 403 })
  }
  const overview = await loadOrganizationVitality(tenant.htxCode)
  if (isVitalityUnavailable(overview)) {
    return NextResponse.json({ error: { code: 'UNAVAILABLE', message: 'Không đọc được dữ liệu sức sống tổ chức' } }, { status: 500 })
  }
  return NextResponse.json({ data: overview })
}

export const GET = withErrorHandler(getVitality)
