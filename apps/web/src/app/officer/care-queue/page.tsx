// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { notFound, redirect } from 'next/navigation'
import { ClipboardList } from 'lucide-react'
import { auth } from '@/auth'
import { PageHeader } from '@/components/ui/PageHeader'
import { CareQueuePanel } from '@/components/features/care-queue/CareQueuePanel'
import { requireTenant } from '@/lib/api/tenant'
import { isCareTicketsEnabled } from '@/lib/flags/care-tickets'

export const dynamic = 'force-dynamic'

/** The care queue (WP09-03) for an officer: actions only on their own tickets. With DXOS_CARE_TICKETS off, the same 404 as for everyone. */
export default async function OfficerCareQueuePage() {
  if (!isCareTicketsEnabled()) notFound()
  const session = await auth()
  if (!session) redirect('/login')
  if (session.user?.role !== 'officer') redirect('/unauthorized')
  await requireTenant()

  return (
    <div>
      <PageHeader icon={<ClipboardList size={28} />} title="Phiếu chăm sóc" description="Hội thoại đã giao cho cán bộ: ai đang chờ, hạn nào sắp quá, ai phụ trách." />
      <CareQueuePanel role="officer" viewerId={session.user.id ?? ''} />
    </div>
  )
}
