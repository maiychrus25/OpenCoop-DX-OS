/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

const transaction = jest.fn(async (work: (tx: unknown) => unknown, _options?: unknown) => work({ freshLeafTicket: { count: jest.fn(async () => 0) }, settlementPeriod: { findFirst: jest.fn(async () => null) } }))
jest.mock('@/infrastructure/db/prisma.client', () => ({ prisma: { $transaction: (...args: [(tx: unknown) => unknown, unknown]) => transaction(...args) } }))

import { PrismaMetricSource } from '@/infrastructure/db/metrics/PrismaMetricSource'

describe('PrismaMetricSource.periodFacts (WP24-01 conditions b and c, against a fake client)', () => {
  const day = (iso: string) => new Date(iso)
  const period = { id: 'p1', status: 'CLOSED', date_from: day('2026-11-01T00:00:00Z'), date_to: day('2026-11-15T00:00:00Z'), closed_at: day('2026-11-16T03:00:00Z') }
  const lines = [
    { id: 'l1', household_id: 'h1', leaf_net_kg: '10.0', payable_vnd: BigInt(100), paid_at: null },
    { id: 'l2', household_id: 'h2', leaf_net_kg: '5.0', payable_vnd: BigInt(0), paid_at: null },
    { id: 'l3', household_id: 'h3', leaf_net_kg: '5.0', payable_vnd: BigInt(50), paid_at: day('2026-11-17T00:00:00Z') },
  ]
  const run = async (over: { period?: unknown; next?: unknown; voided?: { household_id: string; weighed_at: Date }[]; own?: { household_id: string; _min: { weighed_at: Date } }[]; adjusted?: { household_id: string }[] }) => {
    const adjustedWhere: unknown[] = []
    const findFirst = jest.fn()
      .mockResolvedValueOnce('period' in over ? over.period : period)
      .mockResolvedValueOnce('next' in over ? over.next : null)
    transaction.mockImplementationOnce(async (work: (tx: unknown) => unknown) => work({
      settlementPeriod: { findFirst },
      memberSettlement: { findMany: jest.fn(async () => lines) },
      freshLeafTicket: { groupBy: jest.fn(async () => over.own ?? []), findMany: jest.fn(async () => over.voided ?? []) },
      memberLedgerEntry: { findMany: jest.fn(async (args: unknown) => { adjustedWhere.push(args); return over.adjusted ?? [] }) },
    }))
    return { facts: await new PrismaMetricSource().periodFacts('htx-1', 'P1'), findFirst, adjustedWhere }
  }

  it('is null for a period that is not found, and has no flags for a draft', async () => {
    expect((await run({ period: null })).facts).toBeNull()
    const draft = (await run({ period: { ...period, status: 'DRAFT', closed_at: null } })).facts
    expect(draft!.lines.every((l) => !l.voided_in_window && !l.adjusted_after_close)).toBe(true)
  })

  it('flags (b) a voided ticket in the days of the period and not one before them, unless the household weighed earlier in this period', async () => {
    const { facts } = await run({
      // h1 weighed a ticket of this period on 2026-10-28 (before the first day), so its window starts there; h2 has none.
      own: [{ household_id: 'h1', _min: { weighed_at: day('2026-10-28T02:00:00Z') } }],
      voided: [
        { household_id: 'h1', weighed_at: day('2026-10-29T02:00:00Z') }, // inside h1's widened window
        { household_id: 'h2', weighed_at: day('2026-10-29T02:00:00Z') }, // before the days, h2 has no earlier ticket
        { household_id: 'h3', weighed_at: day('2026-11-05T02:00:00Z') }, // inside the days
      ],
    })
    expect(facts!.lines.map((l) => l.voided_in_window)).toEqual([true, false, true])
  })

  it('flags (c) an adjustment after the closing, bounded by the next closing when there is one, and asks for this cooperative and ADJUSTMENT only', async () => {
    const withNext = await run({ next: { closed_at: day('2026-12-01T00:00:00Z') }, adjusted: [{ household_id: 'h3' }] })
    expect(withNext.facts!.lines.map((l) => l.adjusted_after_close)).toEqual([false, false, true])
    expect(withNext.adjustedWhere[0]).toMatchObject({ where: { htx_profile_id: 'htx-1', entry_type: 'ADJUSTMENT', household_id: { in: ['h1', 'h2', 'h3'] }, created_at: { gt: period.closed_at, lt: day('2026-12-01T00:00:00Z') } } })
    const open = await run({})
    expect((open.adjustedWhere[0] as { where: { created_at: object } }).where.created_at).toEqual({ gt: period.closed_at })
    // The next closing is looked for among this cooperative's CLOSED periods closed later.
    expect(open.findFirst.mock.calls[1][0]).toMatchObject({ where: { htx_profile_id: 'htx-1', status: 'CLOSED', closed_at: { gt: period.closed_at } }, orderBy: { closed_at: 'asc' } })
  })
})

describe('PrismaMetricSource snapshots', () => {
  beforeEach(() => transaction.mockClear())

  it('runs the multi-statement reads in one RepeatableRead transaction with a 30 second timeout', async () => {
    const source = new PrismaMetricSource()
    await source.ticketCounts('htx-1', new Date('2026-11-01T00:00:00Z'), new Date('2026-11-02T00:00:00Z'))
    await source.periodLines('htx-1', 'P1')
    expect(transaction).toHaveBeenCalledTimes(2)
    for (const call of transaction.mock.calls) expect((call as unknown[])[1]).toEqual({ isolationLevel: 'RepeatableRead', timeout: 30_000 })
  })
})
