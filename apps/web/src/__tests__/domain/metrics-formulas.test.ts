// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// The WP16-02 golden fixture (SYNTHETIC) as Jest: the same numbers `recompute.py` reproduces, now through the code.

import { computeTicket } from '@/domain/weighing/ticket-math'
import { settleHousehold, type SettleInput } from '@/domain/ledger/settlement'
import { METRIC_CATALOG, findMetric } from '@/domain/metrics/catalog'
import { openPayable, ratioOf } from '@/domain/metrics/formulas'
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

describe('metric catalog', () => {
  it('holds the ten version-1 definitions and the two deprecated legacy ones, once each', () => {
    expect(METRIC_CATALOG).toHaveLength(12)
    expect(new Set(METRIC_CATALOG.map((m) => `${m.id}@${m.version}`)).size).toBe(12)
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
