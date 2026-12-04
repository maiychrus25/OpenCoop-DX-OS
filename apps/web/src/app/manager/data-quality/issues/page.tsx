// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { ClipboardCheck } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { IssueQueue, type IssueSection } from '@/components/features/data-quality/IssueQueue'
import { STATUS_LABEL, STATUS_VALUES, toIssueRow } from '@/components/features/data-quality/issue-labels'
import styles from '@/components/features/data-quality/issue-queue.module.css'
import { requireTenant } from '@/lib/api/tenant'
import { isMetricShadowEnabled } from '@/lib/flags/metric-shadow'
import { ListDataQualityIssuesUseCase } from '@/application/data-quality/DataQualityIssueUseCases'
import { PrismaDataQualityIssueRepository } from '@/infrastructure/db/data-quality/PrismaDataQualityIssueRepository'
import type { DqStatus } from '@/domain/data-quality/rules'

export const dynamic = 'force-dynamic'

const BASE = '/manager/data-quality/issues'
const PAGE_SIZE = 50
const CURSOR_MAX = 64
const UNKNOWN_STATUS = 'Trạng thái này không có trong danh sách. Hãy chọn một mục ở trên.'
const BAD_CURSOR = 'Liên kết trang này không hợp lệ. Hãy mở lại danh sách từ đầu.'
const EMPTY_OPEN = 'Chưa có việc cần xử lý'
const EMPTY_LIST = 'Chưa có mục nào trong danh sách này.'

type SearchParams = Record<string, string | string[] | undefined>

/** A repeated parameter arrives as an array: the first value wins. */
function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

function hrefFor(status: DqStatus | null, cursor: string | null = null): string {
  const params = new URLSearchParams()
  if (status) params.set('status', status)
  if (cursor) params.set('cursor', cursor)
  const query = params.toString()
  return query ? `${BASE}?${query}` : BASE
}

/** The manager's queue of data quality items. Shadow only: with DXOS_METRIC_SHADOW off the page is a 404 for everyone. */
export default async function DataQualityIssuesPage({ searchParams }: { searchParams: SearchParams }) {
  // The switch is read before the tenant, so with it off the answer does not depend on who asks.
  if (!isMetricShadowEnabled()) notFound()
  const tenant = await requireTenant()
  if (tenant.role !== 'manager') redirect('/unauthorized')

  const statusParam = firstValue(searchParams.status) || null
  const cursorParam = firstValue(searchParams.cursor)
  const cursorBad = cursorParam !== undefined && (cursorParam.length < 1 || cursorParam.length > CURSOR_MAX)
  const statusKnown = statusParam === null || (STATUS_VALUES as readonly string[]).includes(statusParam)
  const list = new ListDataQualityIssuesUseCase(new PrismaDataQualityIssueRepository())
  const actor = { htxProfileId: tenant.htxProfileId, userId: tenant.userId, role: tenant.role }

  let sections: IssueSection[] = []
  let emptyText = EMPTY_OPEN
  let problem: string | null = null
  if (!statusKnown) problem = UNKNOWN_STATUS
  else if (cursorBad || (cursorParam !== undefined && statusParam === null)) problem = BAD_CURSOR
  else if (statusParam === null) {
    // The work to do: the open and the acknowledged items, one read each (the list returns one status at a time).
    const groups: DqStatus[] = ['OPEN', 'ACKNOWLEDGED']
    const pages = await Promise.all(groups.map((status) => list.execute(actor, { status, limit: PAGE_SIZE, cursor: null })))
    sections = groups.map((status, index) => ({
      key: status,
      title: status === 'OPEN' ? 'Mục mới, chưa ai nhận' : 'Đã nhận, chưa đóng',
      items: pages[index].items.map(toIssueRow),
      nextHref: pages[index].next_cursor ? hrefFor(status, pages[index].next_cursor) : null,
    }))
  } else {
    const status = statusParam as DqStatus
    const page = await list.execute(actor, { status, limit: PAGE_SIZE, cursor: cursorParam ?? null })
    sections = [{
      key: status,
      title: STATUS_LABEL[status],
      items: page.items.map(toIssueRow),
      nextHref: page.next_cursor ? hrefFor(status, page.next_cursor) : null,
    }]
    // A single status never says "no work": the other group may still hold items, or a cursor may simply match nothing.
    emptyText = EMPTY_LIST
  }

  const tabs: { href: string; label: string; active: boolean }[] = [
    { href: hrefFor(null), label: 'Cần xử lý', active: statusParam === null },
    ...STATUS_VALUES.map((status) => ({ href: hrefFor(status), label: STATUS_LABEL[status], active: statusParam === status })),
  ]

  return (
    <div>
      <PageHeader
        icon={<ClipboardCheck size={28} />}
        title="Dữ liệu cần xử lý"
        description="Đóng một mục không sửa số liệu đã lưu và không tính lại số liệu nào."
      />
      <nav aria-label="Lọc theo trạng thái" className={styles.tabs}>
        {tabs.map((tab) => (
          <Link key={tab.href} href={tab.href} aria-current={tab.active ? 'page' : undefined} className={`${styles.tab} ${tab.active ? styles.tabActive : ''}`.trim()}>
            {tab.label}
          </Link>
        ))}
      </nav>
      {problem ? <p className={styles.notice}>{problem}</p> : <IssueQueue sections={sections} emptyText={emptyText} />}
    </div>
  )
}
