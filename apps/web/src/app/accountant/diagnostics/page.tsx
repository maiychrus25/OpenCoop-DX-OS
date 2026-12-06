// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { notFound, redirect } from 'next/navigation'
import { Activity } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { AnomalyDrilldownPanel } from '@/components/features/anomaly-drilldown/AnomalyDrilldownPanel'
import { signalsFor } from '@/components/features/anomaly-drilldown/drilldown-format'
import { requireTenant } from '@/lib/api/tenant'
import { isAnomalyDrilldownEnabled } from '@/lib/flags/anomaly-drilldown'

export const dynamic = 'force-dynamic'

/** Read-only drill-down of the pilot signals this role may read (switch DXOS_ANOMALY_DRILLDOWN, off by default). */
export default async function AccountantDiagnosticsPage() {
  // With the switch off the answer is the same 404 for everyone, before the session is read.
  if (!isAnomalyDrilldownEnabled()) notFound()
  const tenant = await requireTenant()
  if (tenant.role !== 'accountant') redirect('/unauthorized')
  return (
    <div>
      <PageHeader icon={<Activity size={28} />} title="Phân tích chẩn đoán" description="Các số chỉ mô tả những gì đã ghi nhận; chúng không cho biết vì sao." />
      <AnomalyDrilldownPanel signals={signalsFor('accountant')} role="accountant" />
    </div>
  )
}
