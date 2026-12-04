// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { paramOf, requireRole } from '@/lib/api/route-helpers'
import { assertHpdiAssessmentEnabled, hpdiMiniContext } from '@/lib/api/hpdi-mini-route'
import { requireTenant } from '@/lib/api/tenant'
import { hpdiMiniCsv } from '@/lib/api/hpdi-mini-csv'

export const dynamic = 'force-dynamic'

async function exportCsv(_request: Request, context: unknown) {
  assertHpdiAssessmentEnabled()
  const tenant = await requireTenant()
  requireRole(tenant, 'manager')
  const { who, useCase } = hpdiMiniContext(tenant)
  const { csv, filename } = hpdiMiniCsv(await useCase.snapshotForExport(who, await paramOf(context)), new Date())
  return new NextResponse(`﻿${csv}`, {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${filename}"` },
  })
}

export const GET = withErrorHandler(exportCsv)
