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

export default async function AccountantTasksPage() {
  const session = await auth()
  if (!session) redirect('/login')
  if (session.user?.role !== 'accountant') redirect('/unauthorized')
  await requireTenant()

  return (
    <div>
      <PageHeader icon={<ListChecks size={28} />} title="Việc của tôi" description="Việc được giao cho kế toán, kể cả việc phải nộp kết quả để nghiệm thu." />
      <StaffTaskPanel role="accountant" viewerId={session.user.id ?? ''} handoverEnabled={isStaffTaskHandoverEnabled()} sopLinkEnabled={isSopLinkEnabled()} />
    </div>
  )
}
