// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ForbiddenError, NotFoundError, ValidationError } from '@/domain/errors'
import type { DataQualityIssueRepository, OpenIssue, OpenIssueAt } from '@/domain/data-quality/ports/DataQualityIssueRepository'
import type { MetricFigureRepository, PublishedMetricObservation } from '@/domain/metrics/ports/MetricFigureRepository'
import { metricRecordId } from '@/domain/metrics/quality'
import { ReadMetricFigureUseCase } from '@/application/metrics/ReadMetricFigureUseCase'

const NOW = new Date('2026-11-29T05:00:00Z')
const FROM = new Date('2026-11-27T17:00:00Z')
const TO = new Date('2026-11-28T17:00:00Z')

const stored = (over: Partial<PublishedMetricObservation & { htx: string }> = {}): PublishedMetricObservation & { htx: string } => ({
  htx: 'htx-1', id: 'obs-1', metric_id: 'leaf.net_kg', version: 1, scope_key: 'htx', as_of: TO, state: 'ok', value: '79.4', numerator: null, denominator: null, data_status: 'real',
  detail: null, quality: { rows: 3 }, read_at: '2026-11-29T00:20:00.000Z', period_from: FROM, period_to: TO, source_hash: 'hash-1', published_by: 'manager:u-1', supersedes_id: null,
  created_at: new Date('2026-11-29T00:20:01Z'), ...over,
})

function build(rows: ReturnType<typeof stored>[] = [], issues: Record<string, OpenIssue[]> = {}, open: Record<string, OpenIssueAt[]> = {}) {
  const calls: string[] = []
  const figures: MetricFigureRepository = {
    latest: async (htx, metricId, version, scopeKey, windowDays) => {
      calls.push(`latest:${metricId}:${scopeKey}:${windowDays}`)
      const found = rows.find((r) => r.htx === htx && r.metric_id === metricId && r.version === version && (scopeKey === null ? r.scope_key.startsWith('period:') : r.scope_key === scopeKey))
      return found ?? null
    },
    chain: async (htx, id) => { calls.push(`chain:${id}`); return rows.filter((r) => r.htx === htx && (r.id === id || r.supersedes_id === null)).slice(0, 2).map((r) => ({ id: r.id, as_of: r.as_of, source_hash: r.source_hash, created_at: r.created_at })) },
    definition: async (metricId, version) => ({ metric_id: metricId, version, window_kind: 'window', aggregation: 'sum', formula_ref: `MetricReader:${metricId}`, source: { table: 'app_tea.fresh_leaf_tickets', columns: ['net_kg', 'amount_vnd'] }, change_note: 'n', status: 'active' }),
  }
  const issueRepo = {
    openFor: async (htx: string, table: string, ids: readonly string[]) => { calls.push(`openFor:${htx}:${table}:${ids.join(',')}`); return ids.flatMap((id) => issues[`${htx}|${id}`] ?? []) },
    openWithPrefix: async (htx: string, table: string, prefix: string) => { calls.push(`openWithPrefix:${htx}:${table}:${prefix}`); return (open[htx] ?? []).filter((i) => i.source_record_id.startsWith(prefix)) },
  } as unknown as DataQualityIssueRepository
  return { calls, useCase: new ReadMetricFigureUseCase(figures, issueRepo, () => NOW) }
}
const caller = (role: 'manager' | 'accountant' | 'officer' = 'manager', extra: { packs?: string[] | null } = {}) => ({ htxProfileId: 'htx-1', role, ...extra })
const Q = { metric_id: 'leaf.net_kg', version: 1, scope: 'htx' }
const recordId = metricRecordId('leaf.net_kg', 1, 'htx', FROM, TO)

describe('ReadMetricFigureUseCase', () => {
  it('published-only, no live compute: the stored row is the answer, as it was stored', async () => {
    const { useCase, calls } = build([stored()])
    const view = await useCase.one(caller(), Q, 'manager')
    expect(view).toMatchObject({ metric_id: 'leaf.net_kg', version: 1, unit: 'kg', scope: 'htx', value: '79.4', state: 'ok', published: true, observation_id: 'obs-1', period_from: FROM.toISOString(), period_to: TO.toISOString(), as_of: TO.toISOString(), read_at: '2026-11-29T00:20:00.000Z' })
    expect(view.badge).toMatchObject({ quality_status: 'ok', level: 'good', data_status: 'real', version_label: 'leaf.net_kg@1', coverage: { rows: 3, denominator: null } })
    // A daily figure is read as a one-day window; nothing but the repository is asked.
    expect(calls.filter((c) => c.startsWith('latest'))).toEqual(['latest:leaf.net_kg:htx:1'])
  })

  it('missing snapshot is missing with no value', async () => {
    const { useCase } = build([])
    const view = await useCase.one(caller(), Q, 'manager')
    expect(view).toMatchObject({ value: null, numerator: null, state: 'missing', published: false, observation_id: null, as_of: null })
    expect(view.badge).toMatchObject({ quality_status: 'missing', level: 'warn', reason: 'NO_PUBLISHED_SNAPSHOT', data_status: 'insufficient_evidence' })
    expect(view.lineage).toBeUndefined()
  })

  it('officer gets 403 for money, before any read', async () => {
    const { useCase, calls } = build([stored({ metric_id: 'leaf.amount_vnd', value: '794000' })])
    await expect(useCase.one(caller('officer'), { ...Q, metric_id: 'leaf.amount_vnd' }, 'officer')).rejects.toMatchObject({ code: 'METRIC_FORBIDDEN' })
    await expect(useCase.one(caller('officer'), { ...Q, metric_id: 'leaf.amount_vnd' }, 'officer')).rejects.toBeInstanceOf(ForbiddenError)
    expect(calls).toEqual([])
    // The list holds only what the role may read.
    const ids = (await build([]).useCase.list(caller('officer'))).map((v) => v.metric_id)
    expect(ids).toEqual(['leaf.net_kg', 'ticket.void_rate'])
  })

  it('agent viewer gets ai.* only', async () => {
    const ai = stored({ metric_id: 'ai.proposal_approval_rate', value: '0.7500', denominator: '8' })
    const { useCase, calls } = build([ai, stored()])
    await expect(useCase.one(caller(), Q, 'agent')).rejects.toMatchObject({ code: 'METRIC_FORBIDDEN' })
    expect(calls).toEqual([])
    const view = await useCase.one(caller(), { metric_id: 'ai.proposal_approval_rate', version: 1, scope: 'htx' }, 'agent')
    expect(view).toMatchObject({ value: '0.7500', unit: 'ratio', published: true })
    // The agent's lineage never carries a user id; a manager's does.
    expect(view.lineage!.published_by).toBe('manager')
    expect((await useCase.one(caller(), { metric_id: 'ai.proposal_approval_rate', version: 1, scope: 'htx' }, 'manager')).lineage!.published_by).toBe('manager:u-1')
  })

  it('error issue marks error', async () => {
    const issue = { id: 'i-1', rule_id: 'DQ-VAL-06', severity: 'P0_BLOCKER' }
    const { useCase } = build([stored()], { [`htx-1|${recordId}`]: [issue] })
    expect((await useCase.one(caller(), Q, 'manager')).badge).toMatchObject({ quality_status: 'error', level: 'bad', open_issues: [issue] })
  })

  it('an issue about another window does not flag the figure', async () => {
    const issue = { id: 'i-1', rule_id: 'DQ-VAL-06', severity: 'P0_BLOCKER' }
    const other = metricRecordId('leaf.net_kg', 1, 'htx', new Date(FROM.getTime() - 86400000), FROM)
    // An item about the day before leaves the figure of this day clean.
    const { useCase } = build([stored()], { [`htx-1|${other}`]: [issue] })
    expect((await useCase.one(caller(), Q, 'manager')).badge.open_issues).toEqual([])
    // The item about this day does not flag the figure of the next day.
    const clean = build([stored({ period_from: new Date(FROM.getTime() + 86400000), period_to: new Date(TO.getTime() + 86400000) })], { [`htx-1|${recordId}`]: [issue] })
    expect((await clean.useCase.one(caller(), Q, 'manager')).badge.open_issues).toEqual([])
  })

  describe('a source failure leaves no row, only its item', () => {
    const NEWER = metricRecordId('leaf.net_kg', 1, 'htx', TO, new Date(TO.getTime() + 86400000))
    const OLDER = metricRecordId('leaf.net_kg', 1, 'htx', new Date(FROM.getTime() - 86400000), FROM)
    const failure = (recordId: string, over: Partial<OpenIssueAt> = {}): OpenIssueAt => ({ id: 'f-1', rule_id: 'DQ-VAL-06', severity: 'P0_BLOCKER', source_record_id: recordId, ...over })

    it('an open DQ-VAL-06 item of a newer window than the stored row makes the figure error and bad', async () => {
      const { useCase } = build([stored()], {}, { 'htx-1': [failure(NEWER)] })
      const view = await useCase.one(caller(), Q, 'manager')
      expect(view).toMatchObject({ published: true, value: '79.4' })
      expect(view.badge).toMatchObject({ quality_status: 'error', level: 'bad', open_issues: [{ id: 'f-1', rule_id: 'DQ-VAL-06' }] })
    })

    it('with no stored row any open DQ-VAL-06 item of the figure is missing with the P0 making it bad', async () => {
      const { useCase } = build([], {}, { 'htx-1': [failure(OLDER)] })
      const view = await useCase.one(caller(), Q, 'manager')
      expect(view).toMatchObject({ state: 'missing', value: null, published: false })
      expect(view.badge).toMatchObject({ quality_status: 'missing', level: 'bad', reason: 'NO_PUBLISHED_SNAPSHOT', open_issues: [{ id: 'f-1' }] })
    })

    it('a failure older than the stored row, a failure of another scope or metric, another rule and an unparsable id do not flag it', async () => {
      const { useCase } = build([stored()], {}, { 'htx-1': [
        failure(OLDER), failure(metricRecordId('leaf.net_kg', 1, 'htx', TO, TO), { id: 'same-end' }), failure(NEWER, { id: 'v7', rule_id: 'DQ-VAL-07' }), failure('leaf.net_kg@1|htx|garbage', { id: 'bad-id' }),
        failure(metricRecordId('leaf.net_kg', 1, 'htx2', TO, new Date(TO.getTime() + 86400000)), { id: 'other-scope' }),
      ] })
      const view = await useCase.one(caller(), Q, 'manager')
      expect(view.badge).toMatchObject({ quality_status: 'ok', level: 'good', open_issues: [] })
    })

    it('na stays neutral with an open failure, and a figure of the other cooperative is not asked', async () => {
      const q = { metric_id: 'northstar.settlement_line_ok_rate', version: 1, scope: 'period:P1' }
      const na = stored({ metric_id: 'northstar.settlement_line_ok_rate', scope_key: 'period:P1', period_from: TO, period_to: TO, state: 'na', value: null })
      const id = metricRecordId('northstar.settlement_line_ok_rate', 1, 'period:P1', TO, new Date(TO.getTime() + 1000))
      const { useCase, calls } = build([na], {}, { 'htx-1': [failure(id)], 'htx-2': [failure(id, { id: 'theirs' })] })
      expect((await useCase.one(caller(), q, 'manager')).badge).toMatchObject({ quality_status: 'not_applicable', level: 'neutral' })
      expect(calls.filter((c) => c.startsWith('openWithPrefix')).every((c) => c.startsWith('openWithPrefix:htx-1:'))).toBe(true)
    })

    describe('an explicit period with no stored row', () => {
      const Qp = { metric_id: 'settlement.period_total_vnd', version: 1, scope: 'period:P1' }
      const closing = metricRecordId('settlement.period_total_vnd', 1, 'period:P1', TO, TO)

      it('an explicit period with no row and an open source failure is missing and bad, not 404', async () => {
        const { useCase } = build([], {}, { 'htx-1': [failure(closing)] })
        const view = await useCase.one(caller(), Qp, 'manager')
        expect(view).toMatchObject({ state: 'missing', value: null, published: false, scope: 'period:P1' })
        expect(view.badge).toMatchObject({ quality_status: 'missing', level: 'bad', open_issues: [{ id: 'f-1', rule_id: 'DQ-VAL-06' }] })
      })

      it('an explicit period with no row and no failure is 404', async () => {
        await expect(build([], {}, {}).useCase.one(caller(), Qp, 'manager')).rejects.toBeInstanceOf(NotFoundError)
        // Another rule's item is not a failure of the read.
        await expect(build([], {}, { 'htx-1': [failure(closing, { rule_id: 'DQ-VAL-07' })] }).useCase.one(caller(), Qp, 'manager')).rejects.toBeInstanceOf(NotFoundError)
      })

      it("another cooperative's failed period is still 404, same body as an unknown one", async () => {
        const unknown = await build([], {}, {}).useCase.one(caller(), Qp, 'manager').catch((e: Error) => e)
        const theirs = await build([], {}, { 'htx-2': [failure(closing, { id: 'theirs' })] }).useCase.one(caller(), Qp, 'manager').catch((e: Error) => e)
        expect(unknown).toBeInstanceOf(NotFoundError)
        expect(theirs).toBeInstanceOf(NotFoundError)
        expect((theirs as Error).message).toBe((unknown as Error).message)
      })
    })

    it('a list of period metrics looks for failures by the period prefix', async () => {
      const closing = metricRecordId('settlement.period_total_vnd', 1, 'period:P1', TO, TO)
      const { useCase } = build([], {}, { 'htx-1': [failure(closing)] })
      const view = (await useCase.list(caller())).find((v) => v.metric_id === 'settlement.period_total_vnd')!
      expect(view.badge).toMatchObject({ level: 'bad', open_issues: [{ id: 'f-1' }] })
    })
  })


  it('a tea figure reads na PACK_NOT_ENABLED for a cooperative without tea-core, with no read; unknown packs read as tea; the AI rate is unaffected', async () => {
    const { useCase, calls } = build([stored(), stored({ id: 'obs-ai', metric_id: 'ai.proposal_approval_rate', value: '0.5000' })])
    const na = await useCase.one(caller('manager', { packs: [] }), Q, 'manager')
    expect(na).toMatchObject({ value: null, state: 'na', published: false })
    expect(na.badge).toMatchObject({ quality_status: 'not_applicable', level: 'neutral', reason: 'PACK_NOT_ENABLED' })
    expect(calls).toEqual([])
    for (const packs of [null, undefined, ['tea-core']]) expect((await useCase.one(caller('manager', { packs }), Q, 'manager')).published).toBe(true)
    expect((await useCase.one(caller('manager', { packs: [] }), { metric_id: 'ai.proposal_approval_rate', version: 1, scope: 'htx' }, 'manager')).value).toBe('0.5000')
  })

  it('fills the denominator from the stored row, and keeps an na figure neutral even with an open P0 item', async () => {
    const closing = metricRecordId('settlement.line_first_pass_rate', 1, 'period:P1', TO, TO)
    const row = stored({ metric_id: 'settlement.line_first_pass_rate', scope_key: 'period:P1', period_from: TO, period_to: TO, value: '0.5000', numerator: '1', denominator: '2' })
    const { useCase } = build([row], { [`htx-1|${closing}`]: [{ id: 'i-1', rule_id: 'DQ-VAL-07', severity: 'P0_BLOCKER' }] })
    const q = { metric_id: 'settlement.line_first_pass_rate', version: 1, scope: 'period:P1' }
    expect((await useCase.one(caller(), q, 'manager')).badge).toMatchObject({ coverage: { denominator: '2' }, level: 'bad' })
    const na = build([stored({ metric_id: 'northstar.settlement_line_ok_rate', scope_key: 'period:P1', period_from: TO, period_to: TO, state: 'na', value: null })], { [`htx-1|${metricRecordId('northstar.settlement_line_ok_rate', 1, 'period:P1', TO, TO)}`]: [{ id: 'i-9', rule_id: 'DQ-VAL-07', severity: 'P0_BLOCKER' }] })
    expect((await na.useCase.one(caller(), { metric_id: 'northstar.settlement_line_ok_rate', version: 1, scope: 'period:P1' }, 'manager')).badge).toMatchObject({ quality_status: 'not_applicable', level: 'neutral' })
  })

  it('never shows another cooperative: its row is missing for an htx scope and not found for a period; its issue is not read', async () => {
    const theirs = stored({ htx: 'htx-2' })
    const { useCase } = build([theirs, stored({ htx: 'htx-2', metric_id: 'settlement.period_total_vnd', scope_key: 'period:P9' })], { [`htx-2|${recordId}`]: [{ id: 'x', rule_id: 'DQ-VAL-06', severity: 'P0_BLOCKER' }] })
    const view = await useCase.one(caller(), Q, 'manager')
    expect(view).toMatchObject({ state: 'missing', published: false, observation_id: null, value: null })
    expect(view.badge.open_issues).toEqual([])
    await expect(useCase.one(caller(), { metric_id: 'settlement.period_total_vnd', version: 1, scope: 'period:P9' }, 'manager')).rejects.toBeInstanceOf(NotFoundError)
  })

  it('refuses an unknown metric (404), a deprecated one and a scope that does not fit (400), before any read', async () => {
    const { useCase, calls } = build([stored()])
    await expect(useCase.one(caller(), { ...Q, metric_id: 'nope' }, 'manager')).rejects.toBeInstanceOf(NotFoundError)
    await expect(useCase.one(caller(), { ...Q, version: 2 }, 'manager')).rejects.toBeInstanceOf(NotFoundError)
    await expect(useCase.one(caller(), { ...Q, metric_id: 'payable.board_sum_legacy' }, 'manager')).rejects.toMatchObject({ code: 'METRIC_NOT_READABLE' })
    for (const scope of ['household:abc', 'period:', 'htx ', 'period:P1']) await expect(useCase.one(caller(), { ...Q, scope }, 'manager')).rejects.toBeInstanceOf(ValidationError)
    await expect(useCase.one(caller(), { ...Q, metric_id: 'settlement.period_total_vnd', scope: 'htx' }, 'manager')).rejects.toMatchObject({ code: 'METRIC_SCOPE_UNSUPPORTED' })
    expect(calls).toEqual([])
  })

  it('lists one figure per readable active metric, the settlement ones from the newest period, a missing one as missing', async () => {
    const { useCase, calls } = build([stored()])
    const views = await useCase.list(caller())
    expect(views.map((v) => v.metric_id)).toEqual(['leaf.net_kg', 'leaf.amount_vnd', 'ticket.void_rate', 'payable.closed_unpaid_vnd', 'payable.open_total_vnd', 'settlement.period_total_vnd', 'settlement.close_to_paid_hours', 'settlement.line_first_pass_rate', 'period_closed_on_time_rate', 'northstar.settlement_line_ok_rate', 'ai.proposal_approval_rate', 'ai.proposal_approval_rate', 'ai.execution_success_rate', 'ai.cost_per_outcome'])
    expect(views[0].published).toBe(true)
    expect(views[1]).toMatchObject({ value: null, state: 'missing' })
    expect(calls).toContain('latest:settlement.period_total_vnd:null:null')
    expect(views.every((v) => v.lineage === undefined)).toBe(true)
  })

  // Product change that turns this red: the agent cost, success or approval v2 figure becomes readable by an accountant or an officer.
  it('lists the Wave 5 agent figures for the manager only: an accountant and an officer do not see them', async () => {
    const { useCase } = build([stored()])
    expect((await useCase.list(caller())).map((v) => `${v.metric_id}@${v.version}`)).toEqual(expect.arrayContaining(['ai.proposal_approval_rate@2', 'ai.execution_success_rate@1', 'ai.cost_per_outcome@1']))
    for (const role of ['accountant', 'officer'] as const) {
      const ids = (await useCase.list(caller(role))).map((v) => `${v.metric_id}@${v.version}`)
      expect(ids.filter((id) => id.startsWith('ai.'))).toEqual([])
    }
    await expect(useCase.one(caller('accountant'), { metric_id: 'ai.cost_per_outcome', version: 1, scope: 'htx' }, 'accountant')).rejects.toMatchObject({ code: 'METRIC_FORBIDDEN' })
    await expect(useCase.one(caller('officer'), { metric_id: 'ai.cost_per_outcome', version: 1, scope: 'htx' }, 'officer')).rejects.toMatchObject({ code: 'METRIC_FORBIDDEN' })
  })

  it('a lineage carries the definition, the hash, the writer and the chain, the redacted source for an officer', async () => {
    const { useCase } = build([stored()])
    const view = await useCase.one(caller(), Q, 'manager')
    expect(view.lineage).toMatchObject({ formula_ref: 'MetricReader:leaf.net_kg', source_hash: 'hash-1', published_by: 'manager:u-1', definition: { window_kind: 'window', aggregation: 'sum', status: 'active' }, chain: [{ id: 'obs-1', source_hash: 'hash-1' }] })
    const officer = await useCase.one(caller('officer'), Q, 'officer')
    expect(officer.lineage!.definition.source).toEqual({ table: 'app_tea.fresh_leaf_tickets', columns: ['net_kg', { redacted: true }] })
    expect(officer.lineage!.published_by).toBe('manager')
  })
})
