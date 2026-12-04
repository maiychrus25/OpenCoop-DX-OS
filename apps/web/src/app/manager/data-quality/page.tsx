// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { notFound, redirect } from 'next/navigation'
import { ShieldCheck } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import Link from 'next/link'
import { DataQualityBadge, OpenIssueList } from '@/components/features/data-quality/DataQualityBadge'
import { LineagePanel } from '@/components/features/data-quality/LineagePanel'
import { MetricFigureList } from '@/components/features/data-quality/MetricFigureList'
import styles from '@/components/features/data-quality/data-quality.module.css'
import { requireTenant } from '@/lib/api/tenant'
import { isMetricShadowEnabled } from '@/lib/flags/metric-shadow'
import { NotFoundError, ValidationError } from '@/domain/errors'
import { ReadMetricFigureUseCase } from '@/application/metrics/ReadMetricFigureUseCase'
import type { MetricCaller } from '@/application/metrics/MetricReader'
import type { MetricFigureView } from '@/domain/metrics/figure'
import { PrismaMetricObservationRepository } from '@/infrastructure/db/metrics/PrismaMetricObservationRepository'
import { PrismaDataQualityIssueRepository } from '@/infrastructure/db/data-quality/PrismaDataQualityIssueRepository'

export const dynamic = 'force-dynamic'

interface SearchParams {
  metric?: string
  version?: string
  scope?: string
}

type Selection = { kind: 'figure'; figure: MetricFigureView } | { kind: 'sentence'; text: string }

/** The figure the address points at, or the one plain sentence when the read door answers 404 (or 400) for it. Anything else is an error page. */
async function readSelection(useCase: ReadMetricFigureUseCase, caller: MetricCaller, params: SearchParams): Promise<Selection | null> {
  if (params.metric === undefined) return null
  const version = Number(params.version)
  if (!Number.isInteger(version) || version < 1) return { kind: 'sentence', text: 'Liên kết chưa đúng: thiếu phiên bản của chỉ số.' }
  try {
    return { kind: 'figure', figure: await useCase.one(caller, { metric_id: params.metric, version, scope: params.scope ?? 'htx' }, 'manager') }
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ValidationError) return { kind: 'sentence', text: error.message }
    throw error
  }
}

/** Manager only, shadow only: where each registry figure came from and how far it can be trusted. Not linked from any menu or board. */
export default async function ManagerDataQualityPage({ searchParams }: { searchParams: SearchParams }) {
  // With the switch off the answer is the same 404 for everyone, before the session is read.
  if (!isMetricShadowEnabled()) notFound()
  const tenant = await requireTenant()
  // The same answer the manager layout gives any other role.
  if (tenant.role !== 'manager') redirect('/unauthorized')
  const caller = { htxProfileId: tenant.htxProfileId, role: 'manager' as const, packs: tenant.enabledPacks }
  const useCase = new ReadMetricFigureUseCase(new PrismaMetricObservationRepository(), new PrismaDataQualityIssueRepository())
  const figures = await useCase.list(caller)
  const selection = await readSelection(useCase, caller, searchParams)

  return (
    <div className={styles.page}>
      <PageHeader
        icon={<ShieldCheck size={22} />}
        title="Chất lượng số liệu"
        description="Các số đã ghi vào sổ chỉ số, với mức chất lượng của từng số. Trang này chỉ để đối chiếu; không đổi số nào ở màn hình khác."
      />
      {selection && (
        <Link href="/manager/data-quality" className={styles.link}>
          Về danh sách
        </Link>
      )}
      {selection?.kind === 'sentence' && (
        <section className={styles.panel}>
          <p className={styles.sentence}>{selection.text}</p>
        </section>
      )}
      {selection?.kind === 'figure' && (
        <>
          <div className={styles.panel}>
            <h2 className={styles.panelTitle}>{selection.figure.metric_id}</h2>
            <DataQualityBadge figure={selection.figure} />
          </div>
          <OpenIssueList issues={selection.figure.badge.open_issues} />
          {selection.figure.lineage ? (
            <LineagePanel lineage={selection.figure.lineage} />
          ) : (
            <p className={styles.sentence}>
              {selection.figure.published ? 'Không tìm thấy công thức của số này.' : 'Chưa có số đã công bố nên chưa có nguồn để xem.'}
            </p>
          )}
        </>
      )}
      <MetricFigureList figures={figures} />
    </div>
  )
}
