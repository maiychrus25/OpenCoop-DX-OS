// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { generateOrganizationVitalityStrategy } from '@/infrastructure/db/vitality/vitality-services'
import { getCoreToken } from '@/lib/auth/core-token'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'

async function postVitalityStrategyPropose() {
  const session = await auth()
  if (!session?.user) {
    return NextResponse.json({ error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } }, { status: 401 })
  }
  const tenant = await requireTenant()
  if (tenant.role !== 'manager') {
    return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'Chỉ Giám đốc mới được tạo đề xuất chiến lược' } }, { status: 403 })
  }
  const gatewayToken = await getCoreToken().catch(() => null)
  const overview = await generateOrganizationVitalityStrategy({
    htxCode: tenant.htxCode,
    forceRefresh: true,
    gatewayToken,
  })
  return NextResponse.json({ data: overview })
}

export const POST = withErrorHandler(postVitalityStrategyPropose)
