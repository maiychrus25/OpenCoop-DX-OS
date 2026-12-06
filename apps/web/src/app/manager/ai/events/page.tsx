// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { Activity } from 'lucide-react'
import { redirect } from 'next/navigation'
import { AgentNavigation } from '@/components/features/agent/AgentNavigation'
import { PageHeader } from '@/components/ui/PageHeader'
import { Panel } from '@/components/ui'
import { prisma } from '@/infrastructure/db/prisma.client'
import { requireTenant } from '@/lib/api/tenant'
import { logger } from '@/lib/logger'

interface EventEntry {
  id: bigint
  topic: string
  occurred_at: Date
}

const localTime = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  dateStyle: 'short',
  timeStyle: 'short',
})

export default async function ManagerEventsPage() {
  const { role, htxCode } = await requireTenant()
  if (role !== 'manager') redirect('/unauthorized')

  const entries = await prisma.$queryRaw<EventEntry[]>`
    SELECT id, topic, occurred_at FROM core.outbox
    WHERE htx_code = ${htxCode}
    ORDER BY occurred_at DESC, id DESC
    LIMIT 50
  `.catch((error: unknown) => {
    logger.error('Cooperative event history unavailable', { htxCode, error })
    return null
  })

  return (
    <div className="space-y-4">
      <AgentNavigation role="manager" active="events" />
      <PageHeader
        icon={<Activity size={26} />}
        title="Luồng sự kiện"
        description="Tối đa 50 sự kiện gần nhất đã ghi nhận cho HTX."
      />
      <Panel title="Sự kiện đã ghi nhận">
        {entries === null ? (
          <div role="alert" className="space-y-2 p-4">
            <p>Chưa tải được sự kiện.</p>
            <a href="/manager/ai/events" className="text-primary underline">Tải lại</a>
          </div>
        ) : entries.length === 0 ? (
          <p className="p-4 text-muted-foreground">HTX chưa có sự kiện được ghi nhận.</p>
        ) : (
          <ol className="divide-y divide-border px-4 py-1">
            {entries.map((entry) => (
              <li key={entry.id.toString()} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-3">
                <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                  <span className="text-sm text-muted-foreground">#{entry.id.toString()}</span>
                  <strong className="min-w-0 break-all text-sm">{entry.topic}</strong>
                </span>
                <time dateTime={entry.occurred_at.toISOString()} className="text-sm text-muted-foreground">
                  {localTime.format(entry.occurred_at)}
                </time>
              </li>
            ))}
          </ol>
        )}
      </Panel>
    </div>
  )
}
