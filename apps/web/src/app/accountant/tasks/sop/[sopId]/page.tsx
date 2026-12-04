// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { notFound, redirect } from 'next/navigation'
import { auth } from '@/auth'
import { SopSampleView } from '@/components/features/sop-sample/SopSampleView'
import { DIGITAL_PLAYBOOK_SOPS } from '@/domain/playbook/digital-playbook'
import { isLinkedSampleSopId } from '@/domain/playbook/pilot-sop-map'
import { requireTenant } from '@/lib/api/tenant'
import { isSopLinkEnabled } from '@/lib/flags/sop-link'

export const metadata = { title: 'Quy trình mẫu' }

export default async function AccountantSopPage({ params }: { params: { sopId: string } }) {
  // With the switch off the page is not found, for every role and every SOP.
  if (!isSopLinkEnabled()) notFound()
  const session = await auth()
  if (!session) redirect('/login')
  if (session.user?.role !== 'accountant') redirect('/unauthorized')
  await requireTenant()
  const sop = DIGITAL_PLAYBOOK_SOPS.find((item) => item.sopId === params.sopId)
  if (!sop || !isLinkedSampleSopId(sop.sopId)) notFound()

  return <SopSampleView sop={sop} backHref="/accountant/tasks" />
}
