/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { GetActionHubUseCase, type ActionHubSources, type HubCaller, type HubProposal } from '@/application/action-hub/GetActionHubUseCase'
import type { StaffTaskView } from '@/application/agent/staff/StaffTaskService'
import type { DirectorBoard } from '@/domain/board/views'
import type { StrategyPlan } from '@/domain/agent/strategy'
import { logger } from '@/lib/logger'

jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))

const NOW = new Date('2026-12-04T03:00:00Z') // 10:00 on 2026-12-04 in Vietnam
const caller = (role: HubCaller['role'], over: Partial<HubCaller> = {}): HubCaller => ({ userId: 'u-1', role, htxCode: 'TC', htxProfileId: 'htx-tc', enabledPacks: ['tea-core'], ...over })

const task = (id: string, over: Partial<StaffTaskView> = {}): StaffTaskView => ({
  id, title_vi: `Việc ${id}`, note_vi: null, due_date: '2026-12-10', status: 'open', assignee_ref: 'user:u-1', assignee_name: 'An', source_kind: 'manual', source_session_id: null,
  conversation_href: null, created_at: '2026-12-01T00:00:00.000Z', done_at: null, step_code: null, step_title_vi: null, standard_vi: null, subject_kind: null, subject_id: null,
  subject_href: null, goal_key: null, outcome_vi: null, needs_acceptance: false, submitted_at: null, awaiting_acceptance: false, data_status: null, no_acceptor: null, acceptance_degraded: null, source_ref: null, priority: null, ...over,
})
const proposal = (id: string, over: Partial<HubProposal> = {}): HubProposal => ({ id, titleVi: `Đề xuất ${id}`, createdAt: new Date('2026-12-02T00:00:00Z'), canDecide: true, money: false, ownRequest: false, ...over })
const board = (over: Partial<DirectorBoard> = {}): DirectorBoard => ({
  today: '2026-12-04',
  leaf: { net_kg: 10, amount_vnd: '5', tickets: 1, yesterday_net_kg: 9 },
  prices: { published: true, grades: [] },
  payable: { unpaid_lines_vnd: '1', unsettled_leaf_vnd: '2', unsettled_advances_vnd: '0', total_vnd: '3' },
  dry_stock: { grades: [], forecast_dry_kg_14d: 7 },
  receivables: { outstanding_vnd: '0', overdue_count: 0, overdue_vnd: '0', top: [] },
  alerts: [{ kind: 'UNPAID_LINES', count: 2, message: '2 hộ chưa nhận tiền', href: '/manager/settlements' }],
  ...over,
})

function sources(over: Partial<ActionHubSources> = {}): jest.Mocked<ActionHubSources> {
  return {
    tasks: jest.fn(async () => []),
    proposals: jest.fn(async () => []),
    careTickets: jest.fn(async () => ({ tickets: [], more: false })),
    board: jest.fn(async () => board()),
    careEnabled: jest.fn(() => true),
    demo: jest.fn(() => false),
    adoptedPlan: jest.fn(async () => null),
    ...over,
  } as jest.Mocked<ActionHubSources>
}
const run = (s: ActionHubSources, c: HubCaller) => new GetActionHubUseCase(s).execute(c, NOW)
const states = (hub: Awaited<ReturnType<typeof run>>) => Object.fromEntries(hub.blocks.map((b) => [b.key, b.state]))

describe('GetActionHubUseCase: blocks per role', () => {
  it('manager: every block applies; acceptance tasks come from the accept scope', async () => {
    const s = sources({ tasks: jest.fn(async (_c, scope) => (scope === 'mine' ? [task('m')] : [task('a', { awaiting_acceptance: true })])) })
    const hub = await run(s, caller('manager'))
    expect(states(hub)).toEqual({ tasks_mine: 'ok', tasks_to_accept: 'ok', proposals_to_decide: 'empty', care_at_risk: 'empty', board_alerts: 'ok' })
    expect(hub.blocks.map((b) => b.key)).toEqual(['tasks_mine', 'tasks_to_accept', 'proposals_to_decide', 'care_at_risk', 'board_alerts'])
    expect(hub.blocks[1].items[0]).toMatchObject({ id: 'a', action: 'accept_task' })
    expect(hub.role).toBe('manager')
    expect(hub.asOf).toBe(NOW.toISOString())
    expect(hub.kpis).toHaveLength(4)
  })

  it('accountant: no acceptance, no care; board alerts and cards from the money part', async () => {
    const s = sources()
    const hub = await run(s, caller('accountant'))
    expect(states(hub)).toEqual({ tasks_mine: 'empty', tasks_to_accept: 'not_applicable', proposals_to_decide: 'empty', care_at_risk: 'not_applicable', board_alerts: 'ok' })
    expect(s.tasks).toHaveBeenCalledTimes(1)
    expect(s.careTickets).not.toHaveBeenCalled()
    expect(hub.kpis.map((k) => k.id)).toEqual(['leaf_net_kg_today', 'member_payable_total_vnd', 'unpaid_lines_vnd', 'receivables_overdue_count'])
  })

  it('officer: no acceptance, no board, no cards; care applies', async () => {
    const s = sources()
    const hub = await run(s, caller('officer'))
    expect(states(hub)).toEqual({ tasks_mine: 'empty', tasks_to_accept: 'not_applicable', proposals_to_decide: 'empty', care_at_risk: 'empty', board_alerts: 'not_applicable' })
    expect(s.board).not.toHaveBeenCalled()
    expect(hub.kpis).toEqual([])
  })

  it('care is not_applicable, and not read, when its switch is off', async () => {
    const s = sources({ careEnabled: jest.fn(() => false) })
    const hub = await run(s, caller('manager'))
    expect(states(hub).care_at_risk).toBe('not_applicable')
    expect(s.careTickets).not.toHaveBeenCalled()
  })
})

describe('GetActionHubUseCase: items', () => {
  it('maps a task: day boundary overdue, goal, owner, the page it opens and the next action', async () => {
    const s = sources({
      tasks: jest.fn(async () => [
        task('late', { due_date: '2026-12-03', status: 'open', goal_key: 'g.pay' }),
        task('today', { due_date: '2026-12-04', status: 'in_progress' }),
        task('step', { due_date: '2026-12-05', status: 'in_progress', needs_acceptance: true, subject_href: '/manager/settlements/p1' }),
        task('sent', { due_date: '2026-12-06', status: 'in_progress', needs_acceptance: true, submitted_at: '2026-12-04T01:00:00.000Z', awaiting_acceptance: true }),
        task('real', { data_status: 'real' }),
      ]),
    })
    const items = (await run(s, caller('manager'))).blocks[0].items
    const by = Object.fromEntries(items.map((i) => [i.id, i]))
    expect(by.late).toMatchObject({ overdue: true, action: 'start_task', goalKey: 'g.pay', ownerVi: 'An', href: '/manager/tasks', dataStatus: 'insufficient_evidence', kind: 'task' })
    expect(by.today).toMatchObject({ overdue: false, action: 'complete_task' })
    expect(by.step).toMatchObject({ action: 'submit_task', href: '/manager/settlements/p1' })
    expect(by.sent.action).toBe('wait_for_acceptance')
    expect(by.real.dataStatus).toBe('real')
    expect(items[0].id).toBe('late')
  })

  it('an accountant sees decidable proposals and their own waiting money requests, nobody else undecidable ones', async () => {
    const s = sources({
      proposals: jest.fn(async () => [
        proposal('decide'),
        proposal('mine', { canDecide: false, money: true, ownRequest: true }),
        proposal('theirs', { canDecide: false, money: true, ownRequest: false }),
        proposal('other-undecidable', { canDecide: false }),
      ]),
    })
    const items = (await run(s, caller('accountant'))).blocks[2].items
    expect(items.map((i) => [i.id, i.action]).sort()).toEqual([['decide', 'decide_proposal'], ['mine', 'wait_for_approval']])
    expect(items[0].href).toBe('/accountant/ai')
  })

  it('a manager lists only what they may decide, even an own money request', async () => {
    const s = sources({ proposals: jest.fn(async () => [proposal('ok'), proposal('own', { canDecide: false, money: true, ownRequest: true })]) })
    expect((await run(s, caller('manager'))).blocks[2].items.map((i) => i.id)).toEqual(['ok'])
  })

  it('an officer never receives a money item, decidable or not', async () => {
    const s = sources({ proposals: jest.fn(async () => [proposal('journal'), proposal('money', { money: true }), proposal('money-own', { money: true, ownRequest: true, canDecide: false })]) })
    const hub = await run(s, caller('officer'))
    expect(hub.blocks[2].items.map((i) => i.id)).toEqual(['journal'])
    expect(JSON.stringify(hub)).not.toMatch(/money/)
    expect(hub.kpis).toEqual([])
  })

  it('care tickets: breached is overdue; an officer gets only their own; a manager all; the link is the conversation page', async () => {
    const tickets = [
      { id: 'k1', sessionId: 's1', openedAt: new Date('2026-12-01T00:00:00Z'), ownerUserId: 'u-1', level: 'breached' as const, dataStatus: 'real' as const },
      { id: 'k2', sessionId: 's2', openedAt: new Date('2026-12-02T00:00:00Z'), ownerUserId: 'u-2', level: 'warning' as const, dataStatus: null },
    ]
    const s = sources({ careTickets: jest.fn(async () => ({ tickets, more: false })) })
    const manager = (await run(s, caller('manager'))).blocks[3].items
    expect(manager.map((i) => [i.id, i.overdue])).toEqual([['k1', true], ['k2', false]])
    expect(manager[0]).toMatchObject({ href: '/manager/conversations/s1', action: 'open_conversation' })
    const officer = (await run(s, caller('officer'))).blocks[3].items
    expect(officer.map((i) => i.id)).toEqual(['k1'])
    expect(officer[0].href).toBe('/officer/conversations/s1')
  })

  it('an officer whose page of tickets was full is told the block is partial, never a bare empty', async () => {
    const s = sources({ careTickets: jest.fn(async () => ({ tickets: [], more: true })) })
    const officer = (await run(s, caller('officer'))).blocks[3]
    expect(officer).toMatchObject({ state: 'empty', partial: true })
    expect((await run(sources(), caller('officer'))).blocks[3].partial).toBe(false)
  })

  it('a block cut at 20 items is partial; one with exactly 20 is not', async () => {
    const make = (n: number) => Array.from({ length: n }, (_, i) => task(`t${i}`))
    expect((await run(sources({ tasks: jest.fn(async () => make(21)) }), caller('officer'))).blocks[0]).toMatchObject({ partial: true })
    expect((await run(sources({ tasks: jest.fn(async () => make(20)) }), caller('officer'))).blocks[0]).toMatchObject({ partial: false })
  })

  it('dataStatus: a task and a care ticket carry their own value (null is insufficient_evidence); proposals, alerts and valued cards are real', async () => {
    const s = sources({
      tasks: jest.fn(async (_c, scope) => (scope === 'mine' ? [task('r', { data_status: 'real' }), task('s', { data_status: 'synthetic' }), task('n', { data_status: null })] : [])),
      proposals: jest.fn(async () => [proposal('p')]),
      careTickets: jest.fn(async () => ({ tickets: [{ id: 'k', sessionId: 's', openedAt: NOW, ownerUserId: 'u-1', level: 'warning' as const, dataStatus: 'synthetic' as const }, { id: 'k2', sessionId: 's2', openedAt: NOW, ownerUserId: 'u-1', level: 'warning' as const, dataStatus: null }], more: false })),
    })
    const hub = await run(s, caller('manager'))
    const status = (key: string) => Object.fromEntries(hub.blocks.find((b) => b.key === key)!.items.map((i) => [i.id, i.dataStatus]))
    expect(status('tasks_mine')).toEqual({ r: 'real', s: 'synthetic', n: 'insufficient_evidence' })
    expect(status('proposals_to_decide')).toEqual({ p: 'real' })
    expect(status('care_at_risk')).toEqual({ k: 'synthetic', k2: 'insufficient_evidence' })
    expect(status('board_alerts')).toEqual({ 'alert:UNPAID_LINES': 'real' })
    expect(hub.kpis.every((k) => k.dataStatus === 'real')).toBe(true)
  })

  it('on a demo installation every item, alert and card with a value is synthetic', async () => {
    const s = sources({
      demo: jest.fn(() => true),
      tasks: jest.fn(async (_c, scope) => (scope === 'mine' ? [task('r', { data_status: 'real' })] : [task('a', { awaiting_acceptance: true, data_status: null })])),
      proposals: jest.fn(async () => [proposal('p')]),
      careTickets: jest.fn(async () => ({ tickets: [{ id: 'k', sessionId: 's', openedAt: NOW, ownerUserId: 'u-1', level: 'warning' as const, dataStatus: 'real' as const }], more: false })),
    })
    const hub = await run(s, caller('manager'))
    expect(hub.blocks.flatMap((b) => b.items).length).toBe(5)
    expect(hub.blocks.flatMap((b) => b.items).every((i) => i.dataStatus === 'synthetic')).toBe(true)
    expect(hub.kpis.every((k) => k.dataStatus === 'synthetic')).toBe(true)
  })

  it('board alerts become items with their own href', async () => {
    const hub = await run(sources(), caller('manager'))
    expect(hub.blocks[4].items).toEqual([expect.objectContaining({ id: 'alert:UNPAID_LINES', titleVi: '2 hộ chưa nhận tiền', href: '/manager/settlements', kind: 'board_alert', dataStatus: 'real' })])
  })

  it('top is the rule of the domain over all blocks, at most three', async () => {
    const s = sources({
      tasks: jest.fn(async (_c, scope) => (scope === 'mine' ? [task('t1', { due_date: '2026-12-02' }), task('t2', { due_date: '2026-12-20' })] : [])),
      proposals: jest.fn(async () => [proposal('p1')]),
    })
    const hub = await run(s, caller('manager'))
    expect(hub.top.map((i) => i.id)).toEqual(['t1', 't2', 'p1'])
  })

  it('a block is cut to 20 items after ordering, so the most urgent survive', async () => {
    const many = Array.from({ length: 30 }, (_, i) => task(`t${String(i).padStart(2, '0')}`, { due_date: `2026-12-${String(30 - i).padStart(2, '0')}` }))
    const s = sources({ tasks: jest.fn(async () => many) })
    const items = (await run(s, caller('officer'))).blocks[0].items
    expect(items).toHaveLength(20)
    expect(items[0].dueDate).toBe('2026-12-01')
  })

  it('makes one call to each reader, never one per item', async () => {
    const s = sources({ tasks: jest.fn(async () => []), proposals: jest.fn(async () => [proposal('p1'), proposal('p2')]) })
    await run(s, caller('manager'))
    expect(s.tasks).toHaveBeenCalledTimes(2)
    expect(s.proposals).toHaveBeenCalledTimes(1)
    expect(s.careTickets).toHaveBeenCalledTimes(1)
    expect(s.board).toHaveBeenCalledTimes(1)
  })
})

describe('GetActionHubUseCase: each block fails alone', () => {
  it('one block that throws is error with no items and no message; the others are intact', async () => {
    const s = sources({
      proposals: jest.fn(async () => { throw new Error('secret db host leaked') }),
      tasks: jest.fn(async () => [task('m')]),
    })
    const hub = await run(s, caller('manager'))
    expect(states(hub)).toMatchObject({ tasks_mine: 'ok', proposals_to_decide: 'error', board_alerts: 'ok' })
    expect(hub.blocks[2].items).toEqual([])
    expect(JSON.stringify(hub)).not.toContain('secret db host')
    expect(hub.kpis).toHaveLength(4)
  })

  it.each(['tasks', 'careTickets'] as const)('a thrown %s reader leaves the rest', async (name) => {
    const s = sources({ [name]: jest.fn(async () => { throw new Error('x') }) })
    const hub = await run(s, caller('manager'))
    expect(hub.blocks.filter((b) => b.state === 'error').length).toBeGreaterThan(0)
    expect(hub.blocks.find((b) => b.key === 'board_alerts')?.state).toBe('ok')
  })

  it('a board that throws makes the alerts block error and every card null, the other blocks intact', async () => {
    const s = sources({ board: jest.fn(async () => { throw new Error('boom') }), tasks: jest.fn(async () => [task('m')]) })
    const hub = await run(s, caller('manager'))
    expect(states(hub)).toMatchObject({ tasks_mine: 'ok', board_alerts: 'error' })
    expect(hub.kpis).toHaveLength(4)
    expect(hub.kpis.every((k) => k.value === null && k.dataStatus === 'insufficient_evidence')).toBe(true)
  })

  it('an alert block of the board that failed to load is an error, not "no alerts"', async () => {
    const hub = await run(sources({ board: jest.fn(async () => board({ alerts: null })) }), caller('manager'))
    expect(states(hub).board_alerts).toBe('error')
  })
})

describe('GetActionHubUseCase: neutral mode (a cooperative known to have no tea pack)', () => {
  it('loads no tea data, has no board block and no cards; the core blocks still answer', async () => {
    const s = sources({ tasks: jest.fn(async () => [task('m')]), proposals: jest.fn(async () => [proposal('p')]) })
    for (const role of ['manager', 'accountant', 'officer'] as const) {
      const hub = await run(s, caller(role, { enabledPacks: [] }))
      expect(hub.neutral).toBe(true)
      expect(hub.kpis).toEqual([])
      expect(hub.blocks.find((b) => b.key === 'board_alerts')).toEqual({ key: 'board_alerts', state: 'not_applicable', items: [], partial: false })
      expect(hub.blocks.find((b) => b.key === 'tasks_mine')?.state).toBe('ok')
    }
    expect(s.board).not.toHaveBeenCalled()
  })

  it('unknown packs read as tea (not neutral) and a tea cooperative is not neutral', async () => {
    expect((await run(sources(), caller('manager', { enabledPacks: undefined }))).neutral).toBe(false)
    expect((await run(sources(), caller('manager', { enabledPacks: ['tea-core'] }))).neutral).toBe(false)
  })
})

describe('GetActionHubUseCase: goal name (goalLabelVi)', () => {
  const plan = { goals: [{ key: 'g_a', label_vi: 'Tăng sản lượng' }, { key: 'g_b', label_vi: 'Giảm tồn kho' }] } as unknown as StrategyPlan
  const mineWithGoal = (over: Partial<ActionHubSources> = {}) =>
    sources({ tasks: jest.fn(async (_c, scope) => (scope === 'mine' ? [task('a', { goal_key: 'g_a' }), task('x', { goal_key: 'g_zz' }), task('n')] : [])), adoptedPlan: jest.fn(async () => plan), ...over })
  const labels = (hub: Awaited<ReturnType<typeof run>>) => Object.fromEntries(hub.blocks[0].items.map((i) => [i.id, i.goalLabelVi]))

  it('manager: the label of the key in the adopted plan; a key not in the plan, or no key, is null', async () => {
    const hub = await run(mineWithGoal(), caller('manager'))
    expect(labels(hub)).toEqual({ a: 'Tăng sản lượng', x: null, n: null })
    expect(hub.top.find((i) => i.id === 'a')?.goalLabelVi).toBe('Tăng sản lượng')
  })

  it("reads the plan once, for the caller's cooperative and the season of the injected clock", async () => {
    const s = mineWithGoal()
    await run(s, caller('manager', { htxCode: 'ZZ' }))
    expect(s.adoptedPlan).toHaveBeenCalledTimes(1)
    expect(s.adoptedPlan).toHaveBeenCalledWith('ZZ', '2026-Q4')
  })

  it('the season follows the Vietnam day on each side of a quarter boundary', async () => {
    const s = mineWithGoal()
    await new GetActionHubUseCase(s).execute(caller('manager'), new Date('2026-03-31T16:59:00Z'))
    await new GetActionHubUseCase(s).execute(caller('manager'), new Date('2026-03-31T17:00:00Z'))
    expect((s.adoptedPlan as jest.Mock).mock.calls.map((c) => c[1])).toEqual(['2026-Q1', '2026-Q2'])
  })

  it('a goal whose label is empty gives null, not an empty name', async () => {
    const empty = { goals: [{ key: 'g_a', label_vi: '' }] } as unknown as StrategyPlan
    const hub = await run(mineWithGoal({ adoptedPlan: jest.fn(async () => empty) }), caller('manager'))
    expect(labels(hub).a).toBeNull()
  })

  it('no adopted plan gives null labels', async () => {
    const hub = await run(mineWithGoal({ adoptedPlan: jest.fn(async () => null) }), caller('manager'))
    expect(labels(hub)).toEqual({ a: null, x: null, n: null })
  })

  it('the plan is not read when no item has a goal key', async () => {
    const s = sources({ tasks: jest.fn(async () => [task('n')]) })
    await run(s, caller('manager'))
    expect(s.adoptedPlan).not.toHaveBeenCalled()
  })

  it.each(['officer', 'accountant'] as const)('%s: the label on their own task only; one plan read', async (role) => {
    const s = sources({
      tasks: jest.fn(async (_c, scope) => (scope === 'mine' ? [task('a', { goal_key: 'g_a' }), task('x', { goal_key: 'g_zz' }), task('n'), task('o', { goal_key: 'g_b', assignee_ref: 'user:u-2' })] : [])),
      adoptedPlan: jest.fn(async () => plan),
    })
    const hub = await run(s, caller(role))
    expect(labels(hub)).toEqual({ a: 'Tăng sản lượng', x: null, n: null, o: null })
    expect(hub.top.find((i) => i.id === 'a')?.goalLabelVi).toBe('Tăng sản lượng')
    expect(s.adoptedPlan).toHaveBeenCalledTimes(1)
    expect(s.adoptedPlan).toHaveBeenCalledWith('TC', '2026-Q4')
  })

  it.each(['officer', 'accountant'] as const)('%s: the plan is not read when the only keyed task is not assigned to them', async (role) => {
    const s = sources({ tasks: jest.fn(async () => [task('o', { goal_key: 'g_a', assignee_ref: 'user:u-2' })]), adoptedPlan: jest.fn(async () => plan) })
    const hub = await run(s, caller(role))
    expect(labels(hub)).toEqual({ o: null })
    expect(s.adoptedPlan).not.toHaveBeenCalled()
  })

  it.each(['officer', 'accountant'] as const)('%s: a failed plan read gives null labels and the same answer otherwise', async (role) => {
    jest.mocked(logger.error).mockClear()
    const throwing = jest.fn(async () => { throw new Error('db down') })
    const failed = await run(mineWithGoal({ adoptedPlan: throwing }), caller(role))
    const healthy = await run(mineWithGoal({ adoptedPlan: jest.fn(async () => null) }), caller(role))
    expect(failed).toEqual(healthy)
    expect(labels(failed)).toEqual({ a: null, x: null, n: null })
    expect(throwing).toHaveBeenCalledTimes(1)
    expect(logger.error).toHaveBeenCalledWith('Action hub goal names failed', { error: expect.any(Error) })
    expect(logger.error).toHaveBeenCalledTimes(1)
  })

  it('manager: the name on every item, also a keyed task of another user in the accept scope', async () => {
    const s = sources({
      tasks: jest.fn(async (_c, scope) => (scope === 'accept' ? [task('o', { goal_key: 'g_a', assignee_ref: 'user:u-2', awaiting_acceptance: true })] : [])),
      adoptedPlan: jest.fn(async () => plan),
    })
    const hub = await run(s, caller('manager'))
    expect(Object.fromEntries(hub.blocks[1].items.map((i) => [i.id, i.goalLabelVi]))).toEqual({ o: 'Tăng sản lượng' })
  })

  it('a failed plan read gives null labels and one log line; the rest equals the healthy answer without labels', async () => {
    jest.mocked(logger.error).mockClear()
    const failed = await run(mineWithGoal({ adoptedPlan: jest.fn(async () => { throw new Error('db down') }) }), caller('manager'))
    const healthy = await run(mineWithGoal({ adoptedPlan: jest.fn(async () => null) }), caller('manager'))
    expect(failed).toEqual(healthy)
    expect(labels(failed)).toEqual({ a: null, x: null, n: null })
    expect(logger.error).toHaveBeenCalledWith('Action hub goal names failed', { error: expect.any(Error) })
    expect(logger.error).toHaveBeenCalledTimes(1)
  })
})
