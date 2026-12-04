/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import fs from 'node:fs'
import path from 'node:path'
import type { DataQualityIssueRepository } from '@/domain/data-quality/ports/DataQualityIssueRepository'
import type { MetricSource } from '@/domain/metrics/ports/MetricSource'
import type { StoredMetricObservation } from '@/domain/metrics/ports/MetricObservationRepository'
import type { MetricFigureRepository } from '@/domain/metrics/ports/MetricFigureRepository'
import { METRIC_CATALOG } from '@/domain/metrics/catalog'
import { MetricReader } from '@/application/metrics/MetricReader'
import { ReadMetricFigureUseCase } from '@/application/metrics/ReadMetricFigureUseCase'
import { ReconcileMetricsUseCase, type PeriodScreens } from '@/application/metrics/ReconcileMetricsUseCase'

jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }))

// Wave 5 S7 (PO decision 2026-12-04, item 11): `ai.proposal_approval_rate@2` exists beside `@1`, in shadow only. Every reader that names
// version 1 keeps returning version 1, and nothing that feeds a screen or the HPDI formula reads the catalog at all.
const NOW = new Date('2026-11-28T03:00:00Z')
const SRC = path.resolve(__dirname, '..', '..')

describe('version 1 of ai.proposal_approval_rate stays what every reader returns while version 2 exists', () => {
  const observation = (version: number, value: string): StoredMetricObservation =>
    ({ id: `row-v${version}`, metric_id: 'ai.proposal_approval_rate', version, scope_key: 'htx', as_of: NOW, state: 'ok', value, data_status: 'synthetic', detail: null, quality: null, read_at: null })

  // Product change that turns this red: the dual-run report picks a version of the approval rate other than 1 (the newest, or the first it finds).
  it('the dual-run report reads version 1 of the stored approval rate, whatever else is stored', async () => {
    const source = { periodLines: async () => ({ period_id: 'p-1', status: 'CLOSED' as const, date_from: '2026-11-01', date_to: '2026-11-10', total_vnd: BigInt(1), paid_vnd: BigInt(0) }) } as unknown as MetricSource
    const screens: PeriodScreens = { settlementTotalVnd: async () => '1', purchasesTotal: async () => null, hpdiApproval: async () => ({ approved: 4, decided: 7 }) }
    // Version 2 is listed first on purpose: a reader that takes the first row by id would return 0.9000.
    const forPeriod = async () => [observation(2, '0.9000'), observation(1, '0.6667')]
    const repository = { append: async () => ({ added: false as const, stored_hash: '' }), appendSuperseding: async () => ({ kind: 'existing' as const }), forPeriod }
    const useCase = new ReconcileMetricsUseCase(new MetricReader(source), source, { read: async () => ({ leaf: null, payable: null }) as never }, () => NOW, { repository, screens })
    const before = process.env.DXOS_METRIC_SHADOW
    process.env.DXOS_METRIC_SHADOW = '1'
    let report
    try { report = await useCase.execute({ htxProfileId: 'htx-1', role: 'manager' }, 'P1', 'synthetic') } finally { if (before === undefined) delete process.env.DXOS_METRIC_SHADOW; else process.env.DXOS_METRIC_SHADOW = before }
    const rows = report!.stored.filter((r) => r.metric_id === 'ai.proposal_approval_rate')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ version: 1, new_value: '0.6667' })
  })

  // Product change that turns this red: the figures door answers a version-1 question from a version-2 row, or drops the version from the question.
  it('the figures door asks its repository for exactly the version it was asked, and each list entry for its own', async () => {
    const asked: string[] = []
    const figures: MetricFigureRepository = {
      latest: async (_h, id, version) => { asked.push(`${id}@${version}`); return null },
      chain: async () => [],
      definition: async () => null,
    }
    const issues = { openFor: async () => [], openWithPrefix: async () => [] } as unknown as DataQualityIssueRepository
    const useCase = new ReadMetricFigureUseCase(figures, issues, () => NOW)
    await useCase.one({ htxProfileId: 'htx-1', role: 'manager' }, { metric_id: 'ai.proposal_approval_rate', version: 1, scope: 'htx' }, 'manager')
    expect(asked).toEqual(['ai.proposal_approval_rate@1'])
    asked.length = 0
    await useCase.list({ htxProfileId: 'htx-1', role: 'manager' })
    expect(asked.filter((a) => a.startsWith('ai.proposal_approval_rate'))).toEqual(['ai.proposal_approval_rate@1', 'ai.proposal_approval_rate@2'])
  })

  // Product change that turns this red: the HPDI source, the A10 reader, the board or an agent module starts reading the metric catalog (and so a version by id).
  it('no module of the HPDI formula, the board or the agent layer imports the metric catalog or the registry reader', () => {
    const importing: string[] = []
    const scan = (dir: string) => fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) return entry.name === '__tests__' ? undefined : scan(full)
      if (/\.tsx?$/.test(entry.name) && /from ['"]@\/(domain|application)\/metrics\//.test(fs.readFileSync(full, 'utf8'))) importing.push(path.relative(SRC, full).split(path.sep).join('/'))
    })
    for (const dir of ['application/hpdi', 'infrastructure/db/hpdi', 'domain/hpdi', 'application/board', 'infrastructure/db/board', 'application/agent', 'infrastructure/db/agent', 'domain/agent']) {
      if (fs.existsSync(path.join(SRC, dir))) scan(path.join(SRC, dir))
    }
    expect(importing).toEqual([])
  })

  it('the catalog holds version 1 and version 2 of the approval rate, both active, once each', () => {
    expect(METRIC_CATALOG.filter((m) => m.id === 'ai.proposal_approval_rate').map((m) => `${m.version}:${m.status}`)).toEqual(['1:active', '2:active'])
  })
})
