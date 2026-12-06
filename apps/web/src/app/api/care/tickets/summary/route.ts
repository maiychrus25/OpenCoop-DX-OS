// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { careTicketOps } from '@/application/care/care-services'
import { requireCareStaff } from '@/lib/api/care-staff'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { requireCareTickets } from '@/lib/flags/care-tickets'
import { isDemoInstallation } from '@/lib/flags/two-person-money'

export const dynamic = 'force-dynamic'

/** The queue header: counts of the cooperative's open tickets, nothing else. */
async function get() {
  requireCareTickets()
  const tenant = await requireCareStaff()
  const summary = await careTicketOps().summary(tenant.htxCode)
  return NextResponse.json({ data: isDemoInstallation() ? { ...summary, dataStatus: 'synthetic' } : summary })
}

export const GET = withErrorHandler(get)
