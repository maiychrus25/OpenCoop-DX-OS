/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { isOverdue, pickTop, orderBlockItems, type HubBlock, type HubItem, type BlockKey } from '@/domain/action-hub/action-hub'
import { buildKpiCards } from '@/domain/action-hub/kpi-cards'
import type { DirectorBoard } from '@/domain/board/views'

const item = (id: string, over: Partial<HubItem> = {}): HubItem => ({
  id, kind: 'task', titleVi: id, dueDate: null, overdue: false, ownerVi: null, goalKey: null, goalLabelVi: null, href: '/x', action: 'open_record', dataStatus: 'real', createdAt: null, ...over,
})
const block = (key: BlockKey, ...items: HubItem[]): HubBlock => ({ key, state: items.length ? 'ok' : 'empty', items, partial: false })
const ids = (items: HubItem[]) => items.map((i) => i.id)

describe('isOverdue (the day boundary is Asia/Ho_Chi_Minh)', () => {
  it.each([
    // 2026-12-04T16:30Z is 23:30 on the 4th in Vietnam; 17:30Z is 00:30 on the 5th.
    ['2026-12-04', '2026-12-04T16:30:00Z', false],
    ['2026-12-04', '2026-12-04T17:30:00Z', true],
    ['2026-12-03', '2026-12-04T16:30:00Z', true],
    ['2026-12-05', '2026-12-04T17:30:00Z', false],
    [null, '2026-12-04T17:30:00Z', false],
  ])('due %s at %s is overdue: %s', (due, now, expected) => {
    expect(isOverdue(due, new Date(now))).toBe(expected)
  })
})

describe('pickTop', () => {
  it('takes overdue first, then the earliest due date, then no due date by oldest creation, then the block order', () => {
    const blocks = [
      block('tasks_mine',
        item('t-later', { dueDate: '2026-12-09' }),
        item('t-overdue-late', { dueDate: '2026-12-03', overdue: true }),
        item('t-nodue-new', { createdAt: '2026-12-02T00:00:00Z' })),
      block('tasks_to_accept', item('a-overdue-early', { dueDate: '2026-12-01', overdue: true })),
      block('proposals_to_decide', item('p-nodue-old', { createdAt: '2026-11-30T00:00:00Z' }), item('p-due', { dueDate: '2026-12-05' })),
      block('care_at_risk', item('c-overdue-nodate', { overdue: true, createdAt: '2026-11-01T00:00:00Z' })),
      block('board_alerts', item('b-alert')),
    ]
    expect(ids(pickTop(blocks))).toEqual(['a-overdue-early', 't-overdue-late', 'c-overdue-nodate'])
    const rest = blocks.map((b) => ({ ...b, items: b.items.filter((i) => !i.overdue) }))
    expect(ids(pickTop(rest))).toEqual(['p-due', 't-later', 'p-nodue-old'])
  })

  it('breaks a full tie by the block order, and puts an item without a creation time last among those without a due date', () => {
    const blocks = [
      block('care_at_risk', item('c', { createdAt: '2026-12-01T00:00:00Z' })),
      block('tasks_mine', item('t', { createdAt: '2026-12-01T00:00:00Z' })),
      block('board_alerts', item('b')),
    ]
    expect(ids(pickTop(blocks))).toEqual(['t', 'c', 'b'])
  })

  it('returns at most three, fewer when there are fewer, and none for nothing', () => {
    expect(pickTop([block('tasks_mine', item('1'), item('2'), item('3'), item('4'))])).toHaveLength(3)
    expect(pickTop([block('tasks_mine', item('1'))])).toHaveLength(1)
    expect(pickTop([block('tasks_mine'), block('board_alerts')])).toEqual([])
  })

  it('does not change its input', () => {
    const b = block('tasks_mine', item('late', { dueDate: '2026-12-09' }), item('soon', { dueDate: '2026-12-05' }))
    pickTop([b])
    expect(ids(b.items)).toEqual(['late', 'soon'])
  })

  it('orders one block by the same rule', () => {
    expect(ids(orderBlockItems('tasks_mine', [item('b', { dueDate: '2026-12-09' }), item('a', { overdue: true, dueDate: '2026-12-01' })]))).toEqual(['a', 'b'])
  })
})

const board = (over: Partial<DirectorBoard> = {}): DirectorBoard => ({
  today: '2026-12-04',
  leaf: { net_kg: 120.5, amount_vnd: '1000', tickets: 3, yesterday_net_kg: 100 },
  prices: { published: true, grades: [] },
  payable: { unpaid_lines_vnd: '500', unsettled_leaf_vnd: '1000', unsettled_advances_vnd: '200', total_vnd: '1300' },
  dry_stock: { grades: [], forecast_dry_kg_14d: 40 },
  receivables: { outstanding_vnd: '9', overdue_count: 2, overdue_vnd: '5', top: [] },
  alerts: [],
  ...over,
})
const AS_OF = '2026-12-04T03:00:00.000Z'

describe('buildKpiCards', () => {
  it('gives the manager four cards from the board, two leading and two lagging, with the figures as the board has them', () => {
    const cards = buildKpiCards('manager', board(), AS_OF)
    expect(cards.map((c) => [c.id, c.kind, c.value, c.dataStatus])).toEqual([
      ['leaf_net_kg_today', 'lagging', 120.5, 'real'],
      ['member_payable_total_vnd', 'lagging', '1300', 'real'],
      ['receivables_overdue_count', 'leading', 2, 'real'],
      ['dry_stock_forecast_14d_kg', 'leading', 40, 'real'],
    ])
    expect(cards.map((c) => c.ownerRoleVi)).toEqual(['Người phụ trách thu mua', 'Kế toán', null, null])
    expect(cards.every((c) => c.asOf === AS_OF && c.drillDownHref.startsWith('/manager/') && c.decisionVi.length > 0)).toBe(true)
  })

  it('gives the accountant only money-part cards, linked into the accountant pages', () => {
    const cards = buildKpiCards('accountant', board(), AS_OF)
    expect(cards.map((c) => c.id)).toEqual(['leaf_net_kg_today', 'member_payable_total_vnd', 'unpaid_lines_vnd', 'receivables_overdue_count'])
    expect(cards.every((c) => c.drillDownHref.startsWith('/accountant/'))).toBe(true)
  })

  it('the owner of a card is the role responsible for the figure, never the viewer; none named is null', () => {
    const accountant = buildKpiCards('accountant', board(), AS_OF)
    expect(accountant.map((c) => [c.id, c.ownerRoleVi])).toEqual([
      ['leaf_net_kg_today', 'Người phụ trách thu mua'], ['member_payable_total_vnd', 'Kế toán'], ['unpaid_lines_vnd', 'Kế toán'], ['receivables_overdue_count', null],
    ])
  })

  it('on a demo installation a card with a value is synthetic; one without a value stays insufficient_evidence', () => {
    const cards = buildKpiCards('manager', board({ leaf: null }), AS_OF, true)
    expect(cards.map((c) => c.dataStatus)).toEqual(['insufficient_evidence', 'synthetic', 'synthetic', 'synthetic'])
  })

  it('gives the officer no card: the board shows the officer nothing', () => {
    expect(buildKpiCards('officer', board(), AS_OF)).toEqual([])
  })

  it('a figure the board does not have is null with insufficient_evidence, never 0', () => {
    const cards = buildKpiCards('manager', board({ leaf: null, dry_stock: { grades: [], forecast_dry_kg_14d: null } }), AS_OF)
    expect(cards.map((c) => [c.id, c.value, c.dataStatus])).toEqual([
      ['leaf_net_kg_today', null, 'insufficient_evidence'],
      ['member_payable_total_vnd', '1300', 'real'],
      ['receivables_overdue_count', 2, 'real'],
      ['dry_stock_forecast_14d_kg', null, 'insufficient_evidence'],
    ])
  })

  it('a real zero stays a zero', () => {
    const cards = buildKpiCards('manager', board({ receivables: { outstanding_vnd: '0', overdue_count: 0, overdue_vnd: '0', top: [] } }), AS_OF)
    expect(cards.find((c) => c.id === 'receivables_overdue_count')).toMatchObject({ value: 0, dataStatus: 'real' })
  })

  it('a board that did not load gives every card null', () => {
    const cards = buildKpiCards('accountant', null, AS_OF)
    expect(cards).toHaveLength(4)
    expect(cards.every((c) => c.value === null && c.dataStatus === 'insufficient_evidence')).toBe(true)
  })
})
