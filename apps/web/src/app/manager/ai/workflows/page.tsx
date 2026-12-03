// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { createHash } from 'node:crypto'
import { Workflow } from 'lucide-react'
import { redirect } from 'next/navigation'
import { AgentNavigation } from '@/components/features/agent/AgentNavigation'
import { PageHeader } from '@/components/ui/PageHeader'
import { requireTenant } from '@/lib/api/tenant'
import { WorkflowEditor } from './WorkflowEditor'

export default async function ManagerWorkflowsPage() {
  const { role, htxCode, userId } = await requireTenant()
  if (role !== 'manager') redirect('/unauthorized')

  const scope = createHash('sha256').update(JSON.stringify([htxCode, userId])).digest('hex')
  return (
    <div className="space-y-4">
      <AgentNavigation role="manager" active="workflows" />
      <PageHeader
        icon={<Workflow size={26} />}
        title="Sơ đồ workflow"
        description="Soạn luồng tự động hóa và tải tệp nháp n8n cho mini-app."
      />
      <WorkflowEditor key={scope} storageKey={`dxos:workflow-draft:v1:${scope}`} />
    </div>
  )
}
