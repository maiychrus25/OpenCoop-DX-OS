// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { notFound, redirect } from 'next/navigation'
import { NotebookPen } from 'lucide-react'
import { auth } from '@/auth'
import { PageHeader } from '@/components/ui/PageHeader'
import { QuickNotesPanel } from '@/components/features/quick-notes/QuickNotesPanel'
import { requireTenant } from '@/lib/api/tenant'
import { isQuickNotesEnabled } from '@/lib/flags/quick-notes'

export const metadata = { title: 'Ghi chú nhanh' }

export default async function AccountantNotesPage() {
  // With the switch off the answer is the same 404 for everyone, before the session is read.
  if (!isQuickNotesEnabled()) notFound()
  const session = await auth()
  if (!session) redirect('/login')
  if (session.user?.role !== 'accountant') redirect('/unauthorized')
  await requireTenant()

  return (
    <div>
      <PageHeader icon={<NotebookPen size={28} />} title="Ghi chú nhanh" description="Ghi lại việc cần nhớ, xem lại, rồi chuyển thành việc của riêng bạn." />
      <QuickNotesPanel role="accountant" />
    </div>
  )
}
