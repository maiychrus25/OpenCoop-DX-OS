// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { redirect } from 'next/navigation'
import { ListChecks } from 'lucide-react'
import { auth } from '@/auth'
import { PageHeader } from '@/components/ui/PageHeader'
import { StaffTaskPanel } from '@/components/features/staff-tasks/StaffTaskPanel'
import { requireTenant } from '@/lib/api/tenant'
import { isStaffTaskHandoverEnabled } from '@/lib/flags/staff-task-handover'
import { isSopLinkEnabled } from '@/lib/flags/sop-link'

export default async function ManagerTasksPage() {
  const session = await auth()
  if (!session) redirect('/login')
  if (session.user?.role !== 'manager') redirect('/unauthorized')
  await requireTenant()
  const handoverEnabled = isStaffTaskHandoverEnabled()

  return (
    <div>
      <PageHeader icon={<ListChecks size={28} />} title="Việc của tôi" description="Việc được giao từ hội thoại khách, khiếu nại và đề xuất của AI." />
      <StaffTaskPanel role="manager" viewerId={session.user.id ?? ''} handoverEnabled={handoverEnabled} sopLinkEnabled={isSopLinkEnabled()} />
    </div>
  )
}
