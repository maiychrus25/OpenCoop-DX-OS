// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { notFound, redirect } from 'next/navigation'
import { Route } from 'lucide-react'
import { auth } from '@/auth'
import { PageHeader } from '@/components/ui/PageHeader'
import { DxJourneyPanel } from '@/components/features/dx-journey/DxJourneyPanel'
import { requireTenant } from '@/lib/api/tenant'
import { isDxJourneyEnabled } from '@/lib/flags/dx-journey'

export default async function AccountantDxJourneyPage() {
  if (!isDxJourneyEnabled()) notFound()
  const session = await auth()
  if (!session) redirect('/login')
  if (session.user?.role !== 'accountant') redirect('/unauthorized')
  await requireTenant()

  return (
    <div>
      <PageHeader icon={<Route size={28} />} title="Hành trình chuyển đổi số" description="Một trọng tâm mỗi lúc: một người phụ trách, một mục tiêu, một chỉ số, một việc tiếp theo." />
      <DxJourneyPanel canRecord={false} />
    </div>
  )
}
