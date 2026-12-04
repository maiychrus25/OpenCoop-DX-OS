// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// The WP16-02 golden fixture (SYNTHETIC) as Jest: the same numbers `recompute.py` reproduces, now through the code.

import { computeTicket } from '@/domain/weighing/ticket-math'
import { settleHousehold, type SettleInput } from '@/domain/ledger/settlement'
import { METRIC_CATALOG, ON_TIME_CLOSE_DAYS, findMetric } from '@/domain/metrics/catalog'
import { closedOnTime, closeToPaid, firstPass, openPayable, ratioOf } from '@/domain/metrics/formulas'
import { GOLDEN as G } from './metrics-golden.fixture'

const big = (n: number) => BigInt(n)
const DAY_MS = 24 * 60 * 60 * 1000
const vnDayWindow = (from: string, to: string) => [new Date(`${from}T00:00:00+07:00`).getTime(), new Date(`${to}T00:00:00+07:00`).getTime() + DAY_MS] as const
const inWindow = (at: string, [a, b]: readonly [number, number]) => new Date(at).getTime() >= a && new Date(at).getTime() < b

const priced = Object.fromEntries(G.tickets.map((t) => [t.id, computeTicket({ grossKg: Number(t.gross), deductionPct: Number(t.ded), priceVndPerKg: G.price_vnd_per_kg })]))
const E = G.expected

describe('golden fixture: tickets, leaf and void rate', () => {
  it('prices every ticket as the fixture says (the half-up tie 9.45 kg gives 9.5 kg)', () => {
    expect(Object.fromEntries(Object.entries(priced).map(([id, p]) => [id, Number(p.amountVnd)]))).toEqual(E.ticket_amounts_vnd)
    expect(priced.T11.netKg).toBe(9.5)
  })

  it('leaf.net_kg and leaf.amount_vnd of the Vietnam day 2026-11-20 count VALID tickets only, with the 00:00 and 23:59 edges', () => {
    const day = G.tickets.filter((t) => t.status === 'VALID' && inWindow(t.at, vnDayWindow('2026-11-20', '2026-11-20')))
    const tenths = day.reduce((sum, t) => sum + Math.round(priced[t.id].netKg * 10), 0)
    expect({ net_kg: (tenths / 10).toFixed(1), amount_vnd: Number(day.reduce((sum, t) => sum + priced[t.id].amountVnd, BigInt(0))), tickets: day.length }).toEqual(E['leaf_day_2026-11-20'])
  })

  it('ticket.void_rate of period P1 is 1 of 7, and no ticket is missing, never 0', () => {
    const win = vnDayWindow(G.period.date_from, G.period.date_to)
    const mine = G.tickets.filter((t) => inWindow(t.at, win))
    expect({ voided: mine.filter((t) => t.status === 'VOIDED').length, total: mine.length }).toEqual(E.ticket_void_rate_period_P1)
    expect(ratioOf(1, 7)).toEqual({ state: 'ok', value: '0.1429' })
    expect(ratioOf(0, 5)).toEqual({ state: 'ok', value: '0.0000' })
    expect(ratioOf(5, 5)).toEqual({ state: 'ok', value: '1.0000' })
    expect(ratioOf(0, 0)).toEqual({ state: 'missing' })
  })

  it('rounds a ratio half up at the fourth decimal', () => {
    expect(ratioOf(1, 8)).toEqual({ state: 'ok', value: '0.1250' })
    expect(ratioOf(1, 16)).toEqual({ state: 'ok', value: '0.0625' })
    expect(ratioOf(1, 32)).toEqual({ state: 'ok', value: '0.0313' }) // 0.03125
  })
})

describe('golden fixture: payable', () => {
  const sum = <T,>(xs: readonly T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0)
  const unpaidOf = (h: string) => sum(G.lines.filter((l) => l.hh === h && l.paid_at === null && l.stored_payable_vnd > 0), (l) => l.stored_payable_vnd)
  const closedUnpaid = sum(G.households, unpaidOf)
  // The household inputs a closing would read: open VALID tickets, open advances, and the ledger balance minus the unpaid payables.
  const open = G.households.flatMap((h): { id: string; input: SettleInput }[] => {
    const leaf = G.tickets.filter((t) => t.hh === h && t.status === 'VALID' && t.line === null)
    const adv = G.open_advances.filter((a) => a.hh === h)
    if (leaf.length === 0 && adv.length === 0) return []
    const balance = sum(G.ledger.filter((e) => e.hh === h), (e) => e.amount_vnd)
    return [{ id: h, input: { leafVnd: leaf.reduce((s, t) => s + priced[t.id].amountVnd, BigInt(0)), advancesVnd: big(sum(adv, (a) => a.amount_vnd)), outstandingVnd: big(balance - unpaidOf(h)) } }]
  })

  it('payable.closed_unpaid_vnd is the unpaid lines of the closed period', () => {
    expect(closedUnpaid).toBe(E.payable_closed_unpaid_vnd)
  })

  it('the closed lines are what settleHousehold gives (the stored numbers are the original)', () => {
    for (const l of G.lines) {
      const leaf = G.tickets.filter((t) => t.line === l.id).reduce((s, t) => s + priced[t.id].amountVnd, BigInt(0))
      const r = settleHousehold({ leafVnd: leaf, advancesVnd: big(l.advances_vnd), outstandingVnd: big(l.outstanding_at_close_vnd) })
      expect([r.payableVnd, r.debtOutVnd]).toEqual([big(l.stored_payable_vnd), big(l.stored_debt_out_vnd)])
    }
  })

  it('payable.open_total_vnd is 1.875.000 and its five parts add up to it', () => {
    const { totalVnd, parts } = openPayable(big(closedUnpaid), open.map((o) => o.input))
    expect(totalVnd).toBe(big(E.payable_open_total_vnd))
    expect(Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, Number(v)]))).toEqual(E.payable_open_parts_vnd)
    expect(parts.closed_unpaid + parts.open_leaf + parts.open_advances + parts.carried_balance + parts.floor_adjustment).toBe(totalVnd)
  })

  it('differs from the old board sum 1.845.000 by -30.000, and the three branches go both ways', () => {
    const { totalVnd } = openPayable(big(closedUnpaid), open.map((o) => o.input))
    const boardSum = big(closedUnpaid) + open.reduce((s, o) => s + o.input.leafVnd - o.input.advancesVnd, BigInt(0))
    expect(boardSum).toBe(big(E.payable_board_legacy_vnd))
    expect(boardSum - totalVnd).toBe(big(E.payable_board_minus_new_vnd))
    const byHousehold: Record<string, number> = {}
    for (const o of open) {
      const diff = o.input.leafVnd - o.input.advancesVnd - settleHousehold(o.input).payableVnd
      if (diff !== BigInt(0)) byHousehold[o.id] = Number(diff)
    }
    // H3 an old debt (board higher), H5 a positive ledger balance (board lower), H6 advances above its leaf money (board lower).
    expect(byHousehold).toEqual(E.payable_board_minus_new_by_household)
  })

  it('a cooperative with nothing open pays only its closed unpaid lines', () => {
    expect(openPayable(big(1000), []).totalVnd).toBe(big(1000))
  })
})

describe('golden fixture: settlement timing, first pass and approval', () => {
  const closedAt = new Date(G.period.closed_at)
  const lineFacts = (line: (typeof G.lines)[number]) => {
    const window = vnDayWindow(G.period.date_from, G.period.date_to)
    const kg = G.tickets.filter((t) => t.line === line.id).reduce((s, t) => s + priced[t.id].netKg, 0)
    return {
      leaf_net_kg: kg.toFixed(1),
      payable_vnd: big(line.stored_payable_vnd),
      paid_at: line.paid_at ? new Date(line.paid_at) : null,
      voided_in_window: G.tickets.some((t) => t.hh === line.hh && t.status === 'VOIDED' && inWindow(t.at, window)),
      adjusted_after_close: G.ledger.some((e) => e.hh === line.hh && e.type === 'ADJUSTMENT' && new Date((e as { created_at?: string }).created_at ?? 0) > closedAt),
    }
  }

  it('settlement.close_to_paid_hours: two paid lines of 6 and 24 hours give median 15.0 and p90 22.2, one unpaid line is censored, a line with nothing to pay is not', () => {
    const lines = G.lines.map((l) => ({ payable_vnd: big(l.stored_payable_vnd), paid_at: l.paid_at ? new Date(l.paid_at) : null }))
    expect(closeToPaid(closedAt, lines)).toEqual({ state: 'ok', median: E.close_to_paid_hours.median.toFixed(1), p90: E.close_to_paid_hours.p90.toFixed(1), n: E.close_to_paid_hours.n, censored: E.close_to_paid_hours.censored })
  })

  it('closeToPaid is missing, never 0, with no paid line; and interpolates an odd count exactly', () => {
    expect(closeToPaid(closedAt, [{ payable_vnd: big(5), paid_at: null }])).toEqual({ state: 'missing', censored: 1 })
    expect(closeToPaid(closedAt, [])).toEqual({ state: 'missing', censored: 0 })
    const at = (hours: number) => ({ payable_vnd: big(1), paid_at: new Date(closedAt.getTime() + hours * 3_600_000) })
    // 1, 2, 10 hours: the median is the middle one; p90 sits 80% of the way from 2 to 10 = 8.4.
    expect(closeToPaid(closedAt, [at(10), at(1), at(2)])).toMatchObject({ median: '2.0', p90: '8.4', n: 3 })
    // 0.25 hours rounds half up at one decimal: 0.3.
    expect(closeToPaid(closedAt, [at(0.25)])).toMatchObject({ median: '0.3', p90: '0.3' })
  })

  it('closeToPaid prints the minus sign once for a line paid before the closing (a negative figure is an incident, not a typo)', () => {
    const at = (hours: number) => ({ payable_vnd: big(1), paid_at: new Date(closedAt.getTime() + hours * 3_600_000) })
    expect(closeToPaid(closedAt, [at(-1.5)])).toMatchObject({ median: '-1.5', p90: '-1.5' })
    expect(closeToPaid(closedAt, [at(-0.25)])).toMatchObject({ median: '-0.2' })
  })

  it('settlement.line_first_pass_rate: one of four lines passes, and L1 fails on d, L3 on b, L4 on c', () => {
    const failedBy = Object.fromEntries(G.lines.map((l) => {
      const r = firstPass([lineFacts(l)])
      return [l.id, r.passed === 1 ? 'pass' : (Object.entries(r.failed_by).find(([, n]) => n === 1) as [string, number])[0]]
    }))
    expect(failedBy).toEqual({ L1: 'd', L2: 'pass', L3: 'b', L4: 'c' })
    const all = firstPass(G.lines.map(lineFacts))
    expect([all.passed, all.lines]).toEqual([E.line_first_pass.passed, E.line_first_pass.lines])
    expect(all.ratio).toEqual({ state: 'ok', value: '0.2500' })
    expect(all.failed_by).toEqual({ b: 1, c: 1, d: 1 })
    // L3 has nothing to pay and is not paid: it failed on b, and a line that passes b and c with nothing to pay passes d by definition.
    expect(firstPass([{ ...lineFacts(G.lines[2]), voided_in_window: false }])).toMatchObject({ passed: 1, zero_payable_lines: 1 })
  })

  it('firstPass leaves out the lines without leaf, and is missing when none is left', () => {
    expect(firstPass([{ leaf_net_kg: '0.0', payable_vnd: big(0), paid_at: null, voided_in_window: false, adjusted_after_close: false }]).ratio).toEqual({ state: 'missing' })
    expect(firstPass([]).ratio).toEqual({ state: 'missing' })
  })

  it('ai.proposal_approval_rate over the cooperative: 4 of the 6 decisions of a person in 28 days, autopilot, pending, expired and old ones out', () => {
    const since = new Date(G.as_of).getTime() - 28 * DAY_MS
    const decided = G.proposals.filter((p) => p.decided_at && ['approved', 'sent_to_staff_app', 'executed', 'failed', 'rejected'].includes(p.status) && p.channel !== 'autopilot' && new Date(p.decided_at).getTime() >= since)
    const approved = decided.filter((p) => p.status !== 'rejected').length
    expect([approved, decided.length]).toEqual([E.ai_approval.v1['journal/daily']!.approved, E.ai_approval.v1['journal/daily']!.decided])
    expect(ratioOf(approved, decided.length)).toEqual({ state: 'ok', value: '0.6667' })
    expect(ratioOf(0, 0)).toEqual({ state: 'missing' })
  })

  it('period_closed_on_time_rate (K = 3): the deadline is the end of the last day plus three days, to the millisecond', () => {
    // P1 ends 2026-11-15; the deadline is 2026-11-18 17:00 UTC (= 2026-11-19 00:00 VN).
    const deadline = new Date('2026-11-18T17:00:00Z')
    const closed = (at: Date) => ({ date_to: '2026-11-15', status: 'CLOSED' as const, closed_at: at })
    expect(ON_TIME_CLOSE_DAYS).toBe(3)
    expect(closedOnTime([closed(closedAt)], new Date(G.as_of), 3)).toMatchObject({ on_time: 1, late_closed: 0, open_overdue: 0, ratio: { value: '1.0000' } })
    // On time means closed strictly before the deadline: closing at the very instant is late (WP16-02 line 196 ruling R-c).
    expect(closedOnTime([closed(deadline)], new Date(G.as_of), 3)).toMatchObject({ on_time: 0, late_closed: 1 })
    expect(closedOnTime([closed(new Date(deadline.getTime() - 1))], new Date(G.as_of), 3).on_time).toBe(1)
    expect(closedOnTime([closed(new Date(deadline.getTime() + 1))], new Date(G.as_of), 3)).toMatchObject({ on_time: 0, late_closed: 1, ratio: { value: '0.0000' } })
  })

  it('counts an open period as late from its deadline on (a draft at the deadline is late), and is missing before it', () => {
    const draft = { date_to: '2026-11-15', status: 'DRAFT' as const, closed_at: null }
    const deadline = new Date('2026-11-18T17:00:00Z').getTime()
    expect(closedOnTime([draft], new Date(deadline - 1), 3)).toEqual({ ratio: { state: 'missing' }, on_time: 0, late_closed: 0, open_overdue: 0 })
    expect(closedOnTime([draft], new Date(deadline), 3)).toMatchObject({ open_overdue: 1, ratio: { value: '0.0000' } })
    // Read as of the deadline, a period that is closed later was still a draft then: its later closing changes nothing already read.
    const closedLater = { date_to: '2026-11-15', status: 'CLOSED' as const, closed_at: new Date(deadline + 3_600_000) }
    expect(closedOnTime([closedLater], new Date(deadline), 3)).toEqual(closedOnTime([draft], new Date(deadline), 3))
    // 2 on time, 1 closed late, 1 open and overdue: 2 of 4.
    const on = { date_to: '2026-11-15', status: 'CLOSED' as const, closed_at: closedAt }
    const late = { date_to: '2026-11-15', status: 'CLOSED' as const, closed_at: new Date('2026-11-25T00:00:00Z') }
    expect(closedOnTime([on, on, late, draft], new Date('2026-12-01T00:00:00Z'), 3)).toMatchObject({ on_time: 2, late_closed: 1, open_overdue: 1, ratio: { value: '0.5000' } })
    expect(closedOnTime([], new Date(), 3).ratio).toEqual({ state: 'missing' })
  })
})

describe('metric catalog', () => {
  it('holds the eleven version-1 definitions (ten of WP16-02 and period_closed_on_time_rate) and the two deprecated legacy ones, once each', () => {
    expect(METRIC_CATALOG).toHaveLength(13)
    expect(new Set(METRIC_CATALOG.map((m) => `${m.id}@${m.version}`)).size).toBe(13)
    expect(findMetric('period_closed_on_time_rate', 1)).toMatchObject({ unit: 'ratio', window: 'window', status: 'active', roles: ['manager', 'accountant'] })
    expect(METRIC_CATALOG.filter((m) => m.status === 'deprecated').map((m) => m.id).sort()).toEqual(['ai.proposal_reject_rate_legacy', 'payable.board_sum_legacy'])
  })

  it('gives the officer weight and void rate only, and no money metric', () => {
    const officer = METRIC_CATALOG.filter((m) => m.roles.includes('officer')).map((m) => m.id)
    expect(officer).toEqual(['leaf.net_kg', 'ticket.void_rate'])
    expect(findMetric('payable.open_total_vnd', 1)?.roles).toEqual(['manager', 'accountant'])
    expect(findMetric('northstar.settlement_line_ok_rate', 1)?.roles).toEqual(['manager'])
    expect(findMetric('leaf.net_kg', 2)).toBeUndefined()
  })
})

describe('the six mandatory fields of a metric (PO decision 2026-12-04, item 9)', () => {
  // Five sit on the definition. The sixth, the data status, is the cooperative's data's, not the formula's: it is a required
  // input of MetricReader.read (see MetricReader.test.ts) and a NOT NULL column with a CHECK on every stored observation.
  it.each(METRIC_CATALOG.map((m) => [`${m.id}@${m.version}`, m] as const))('%s has unit, window, source, owner and a method version', (_name, m) => {
    for (const field of ['unit', 'window', 'source', 'owner'] as const) {
      expect(typeof m[field]).toBe('string')
      expect(m[field].trim()).not.toBe('')
    }
    // The method version is `version`: one integer, so there is no second number that can drift from it.
    expect(Number.isInteger(m.version) && m.version >= 1).toBe(true)
  })

  it('does not fix a data status on a formula', () => {
    for (const m of METRIC_CATALOG) {
      expect(m).not.toHaveProperty('dataStatus')
      expect(m).not.toHaveProperty('methodVersion')
    }
  })
})
