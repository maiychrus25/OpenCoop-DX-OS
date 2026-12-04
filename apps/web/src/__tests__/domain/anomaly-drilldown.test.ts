/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import {
  CLAIM_LEVEL, MAX_WINDOW_DAYS, MIN_RATE_CHANGE_POINTS, MIN_SAMPLE, buildHypothesis, precedingWindow, validateWindow,
  type DriverInput, type HypothesisInput,
} from '@/domain/anomaly/drilldown'

const VOID = 'ticket.void_rate' as const
const BAND = 'batch.out_of_band_rate' as const

const base = (over: Partial<HypothesisInput> = {}): HypothesisInput => ({
  signal: VOID,
  htxProfileId: 'htx-1',
  window: { from: '2026-11-16', to: '2026-11-30' },
  dataStatus: 'real',
  current: { numerator: 6, denominator: 50 },
  baseline: { numerator: 4, denominator: 100 },
  drivers: [],
  evidence: { table: 'app_tea.fresh_leaf_tickets', ids: ['a', 'b'] },
  ...over,
})
// [numerator, denominator] of the value in the window and in the one before it
const driver = (value: string | null, current: [number, number], baseline: [number, number], dimension = 'grade_id'): DriverInput => ({
  dimension, value, current: { numerator: current[0], denominator: current[1] }, baseline: { numerator: baseline[0], denominator: baseline[1] },
})

describe('minimum samples', () => {
  it('are the design numbers', () => {
    expect(MIN_SAMPLE).toEqual({ 'ticket.void_rate': 20, 'batch.out_of_band_rate': 5 })
  })

  it.each([
    [VOID, 19, 'insufficient_evidence'], [VOID, 20, 'ok'], [VOID, 21, 'ok'],
    [BAND, 4, 'insufficient_evidence'], [BAND, 5, 'ok'], [BAND, 6, 'ok'],
  ] as const)('%s with %i in the window is %s', (signal, denominator, state) => {
    const h = buildHypothesis(base({ signal, current: { numerator: 1, denominator }, baseline: { numerator: 0, denominator: 100 } }))
    expect(h.state).toBe(state)
    expect(h.observed.current_value).toBe(state === 'ok' ? Math.round((1 * 1000) / denominator) / 1000 : null)
  })
})

describe('buildHypothesis', () => {
  it('always carries the literal claim level and no verdict', () => {
    const h = buildHypothesis(base())
    expect(h.claim_level).toBe('diagnostic_correlation_only')
    expect(CLAIM_LEVEL).toBe('diagnostic_correlation_only')
    expect(buildHypothesis(base({ current: { numerator: 0, denominator: 0 } })).claim_level).toBe(CLAIM_LEVEL)
  })

  it('has no field named or shaped like a forecast, trend or verdict, at any depth', () => {
    const h = buildHypothesis(base({ drivers: [driver('g1', [5, 30], [1, 60])] }))
    const keys: string[] = []
    const walk = (v: unknown) => {
      if (Array.isArray(v)) v.forEach(walk)
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { keys.push(k); walk(x) }
    }
    walk(h)
    expect(keys.filter((k) => /forecast|predict|trend|project|anomal|abnormal|spike|verdict|cause/i.test(k))).toEqual([])
  })

  it('states the figure, the comparison and the windows with the time zone', () => {
    const h = buildHypothesis(base())
    expect(h.state).toBe('ok')
    expect(h.data_status).toBe('real')
    expect(h.kpi_id).toBe(VOID)
    expect(h.method_version).toBe(1)
    expect(h.htx_profile_id).toBe('htx-1')
    expect(h.observed).toEqual({
      numerator: 6, denominator: 50, current_value: 0.12, baseline_value: 0.04, baseline_n: 100, baseline_unavailable_reason: null,
      window: { from: '2026-11-16', to: '2026-11-30', time_zone: 'Asia/Ho_Chi_Minh' },
      baseline_window: { from: '2026-11-01', to: '2026-11-15', time_zone: 'Asia/Ho_Chi_Minh' },
    })
  })

  it('rounds once, half up, to three decimals', () => {
    const h = buildHypothesis(base({ current: { numerator: 1, denominator: 30 }, baseline: { numerator: 2, denominator: 3000 } }))
    expect(h.observed.current_value).toBe(0.033)
    expect(h.observed.baseline_value).toBe(0.001)
  })

  it('below the minimum: no rate, no comparison, no share, counts kept, data_status insufficient', () => {
    const h = buildHypothesis(base({ current: { numerator: 3, denominator: 19 }, drivers: [driver('g1', [3, 10], [1, 60])] }))
    expect(h.state).toBe('insufficient_evidence')
    expect(h.data_status).toBe('insufficient_evidence')
    expect(h.observed).toMatchObject({ numerator: 3, denominator: 19, current_value: null, baseline_value: null, baseline_n: 100, baseline_unavailable_reason: 'current_below_minimum_sample' })
    expect(h.correlated_drivers).toEqual([{ dimension: 'grade_id', value: 'g1', count: 3, of: 10, rate: null, baseline_count: 1, baseline_of: 60, baseline_rate: 0.017, share_of_delta: null }])
  })

  it('a zero denominator never divides: counts of zero, no rate, no share', () => {
    const h = buildHypothesis(base({ current: { numerator: 0, denominator: 0 }, baseline: { numerator: 0, denominator: 0 }, drivers: [driver('g1', [0, 0], [0, 0])] }))
    expect(h.state).toBe('insufficient_evidence')
    expect(h.observed).toMatchObject({ numerator: 0, denominator: 0, current_value: null, baseline_value: null, baseline_n: 0 })
    expect(h.correlated_drivers[0].share_of_delta).toBeNull()
    expect(h.verification_action).toBeNull()
  })

  it('a preceding window below the minimum gives a null comparison with the reason and no share', () => {
    const h = buildHypothesis(base({ baseline: { numerator: 1, denominator: 19 }, drivers: [driver('g1', [5, 30], [1, 60])] }))
    expect(h.state).toBe('ok')
    expect(h.observed.current_value).toBe(0.12)
    expect(h.observed.baseline_value).toBeNull()
    expect(h.observed.baseline_n).toBe(19)
    expect(h.observed.baseline_unavailable_reason).toBe('baseline_below_minimum_sample')
    expect(h.correlated_drivers[0]).toMatchObject({ count: 5, of: 30, rate: 0.167, baseline_count: 1, baseline_of: 60, share_of_delta: null })
  })

  it('share_of_delta is the driver\'s part of the change in the rate, by integer arithmetic', () => {
    // rate 6/50 = 0.12 against 4/100 = 0.04: the change is 0.08.
    // u1: 5/50 - 1/100 = 0.09; u2: 1/50 - 3/100 = -0.01; 0.09 / 0.08 = 1.125, -0.01 / 0.08 = -0.125
    const h = buildHypothesis(base({ drivers: [driver('g1', [5, 30], [1, 60]), driver('g2', [1, 20], [3, 40])] }))
    expect(h.correlated_drivers.map((d) => d.share_of_delta)).toEqual([1.125, -0.125])
    expect(h.correlated_drivers.reduce((s, d) => s + (d.share_of_delta ?? 0), 0)).toBe(1)
  })

  it('a delta of zero gives a null share, not a division by zero', () => {
    const h = buildHypothesis(base({ current: { numerator: 5, denominator: 50 }, baseline: { numerator: 10, denominator: 100 }, drivers: [driver('g1', [5, 30], [10, 60])] }))
    expect(h.observed.current_value).toBe(0.1)
    expect(h.observed.baseline_value).toBe(0.1)
    expect(h.correlated_drivers[0].share_of_delta).toBeNull()
  })

  it('keeps the other bucket as a null value', () => {
    const h = buildHypothesis(base({ drivers: [driver(null, [2, 5], [2, 5], 'void_reason')] }))
    expect(h.correlated_drivers[0]).toMatchObject({ dimension: 'void_reason', value: null, count: 2 })
  })

  it('lists the fixed confounders and the verification action of the signal, as a description with its owner role', () => {
    const v = buildHypothesis(base())
    expect(v.confounders).toEqual([
      'Đổi nhân viên cân mới', 'Lỗi mạng làm bấm lại hoặc nhập lại phiếu', 'Cân điện tử chập chờn',
    ])
    expect(v.verification_action).toEqual({ title_vi: 'Đối chiếu 6 phiếu hủy với sổ cân tay và xác nhận thao tác người cân', owner_role: 'accountant' })
    const b = buildHypothesis(base({ signal: BAND, current: { numerator: 2, denominator: 8 }, baseline: { numerator: 1, denominator: 9 } }))
    expect(b.confounders).toEqual(['Mưa ẩm đầu vào làm tăng hao hụt tươi/khô', 'Chưa hiệu chuẩn cân mẻ'])
    expect(b.verification_action).toEqual({ title_vi: 'Kiểm tra quy trình sao và ghi chú lệch của 2 mẻ lệch dải', owner_role: 'officer' })
  })

  it('carries the evidence ids as given, ids only', () => {
    expect(buildHypothesis(base()).evidence_refs).toEqual([{ table: 'app_tea.fresh_leaf_tickets', ids: ['a', 'b'] }])
  })
})

describe('share_of_delta guards', () => {
  it('is never given for a person, even when every other condition holds', () => {
    const h = buildHypothesis(base({ drivers: [driver('u1', [5, 30], [1, 60], 'created_by_id'), driver('Thợ A', [5, 30], [1, 60], 'master_name'), driver('Ca 1', [5, 30], [1, 60], 'shift')] }))
    expect(h.correlated_drivers.map((d) => d.share_of_delta)).toEqual([null, null, 1.125])
  })

  it('a weigher whose part of all weighing rises from 20% to 80% at an unchanged personal void rate shows no share, as a person and as any other value', () => {
    // overall 10/100 now against 3/100 before; the weigher voids 10% of what they weigh in both windows
    const input = base({ current: { numerator: 10, denominator: 100 }, baseline: { numerator: 3, denominator: 100 } })
    const person = buildHypothesis({ ...input, drivers: [driver('u1', [8, 80], [2, 20], 'created_by_id')] }).correlated_drivers[0]
    expect(person).toMatchObject({ count: 8, of: 80, rate: 0.1, baseline_count: 2, baseline_of: 20, baseline_rate: 0.1, share_of_delta: null })
    // The same figures under a dimension that is not a person: the overall change is 7 points, so a share is given, and it is the volume effect the docs warn about.
    const other = buildHypothesis({ ...input, drivers: [driver('g1', [8, 80], [2, 20], 'grade_id')] }).correlated_drivers[0]
    expect(other).toMatchObject({ rate: 0.1, baseline_rate: 0.1 })
    expect(other.share_of_delta).toBe(0.857)
  })

  it('is null when the overall rate moved by less than the named number of points, so it cannot be unbounded', () => {
    expect(MIN_RATE_CHANGE_POINTS).toBe(1)
    // 100/1000 = 10.0% against 99/1000 = 9.9%: 0.1 point
    const small = buildHypothesis(base({ current: { numerator: 100, denominator: 1000 }, baseline: { numerator: 99, denominator: 1000 }, drivers: [driver('g1', [60, 500], [10, 500])] }))
    expect(small.correlated_drivers[0].share_of_delta).toBeNull()
  })

  it('is given at exactly one point of change and below it is not', () => {
    // 11/100 against 10/100: exactly 1 point
    const at = buildHypothesis(base({ current: { numerator: 11, denominator: 100 }, baseline: { numerator: 10, denominator: 100 }, drivers: [driver('g1', [11, 50], [9, 50])] }))
    expect(at.correlated_drivers[0].share_of_delta).toBe(2)
    // 109/1000 against 10/100: 0.9 point
    const below = buildHypothesis(base({ current: { numerator: 109, denominator: 1000 }, baseline: { numerator: 10, denominator: 100 }, drivers: [driver('g1', [11, 50], [9, 50])] }))
    expect(below.correlated_drivers[0].share_of_delta).toBeNull()
    // a fall of one point counts as well
    const fall = buildHypothesis(base({ current: { numerator: 10, denominator: 100 }, baseline: { numerator: 11, denominator: 100 }, drivers: [driver('g1', [9, 50], [11, 50])] }))
    expect(fall.correlated_drivers[0].share_of_delta).toBe(2)
  })

  it('is null unless both windows meet the minimum sample', () => {
    const h = buildHypothesis(base({ current: { numerator: 20, denominator: 50 }, baseline: { numerator: 1, denominator: 19 }, drivers: [driver('g1', [20, 50], [1, 19])] }))
    expect(h.correlated_drivers[0].share_of_delta).toBeNull()
  })

  it('gives a value its own rate only when its own denominator meets the minimum sample', () => {
    const h = buildHypothesis(base({ drivers: [driver('g1', [3, 19], [3, 20])] }))
    expect(h.correlated_drivers[0]).toMatchObject({ count: 3, of: 19, rate: null, baseline_count: 3, baseline_of: 20, baseline_rate: 0.15 })
    const b = buildHypothesis(base({ signal: BAND, current: { numerator: 2, denominator: 8 }, baseline: { numerator: 1, denominator: 9 }, drivers: [driver('Ca 1', [2, 5], [1, 4], 'shift')] }))
    expect(b.correlated_drivers[0]).toMatchObject({ rate: 0.4, baseline_rate: null })
  })
})

describe('a dimension that exists only on numerator rows', () => {
  it('shows no denominator and no rate for the void reason, even with 20 or more voids in both windows', () => {
    const h = buildHypothesis(base({ current: { numerator: 25, denominator: 50 }, baseline: { numerator: 20, denominator: 100 }, drivers: [
      { dimension: 'void_reason', value: 'Nhập nhầm', current: { numerator: 25, denominator: 25 }, baseline: { numerator: 20, denominator: 20 } },
      { dimension: 'void_reason', value: null, current: { numerator: 2, denominator: null }, baseline: { numerator: 1, denominator: null } },
    ] }))
    expect(h.correlated_drivers[0]).toMatchObject({ count: 25, of: null, rate: null, baseline_count: 20, baseline_of: null, baseline_rate: null })
    expect(h.correlated_drivers[1]).toMatchObject({ count: 2, of: null, rate: null, baseline_of: null, baseline_rate: null })
    // the count and the share still work
    expect(h.correlated_drivers[0].share_of_delta).not.toBeNull()
  })

  it('does not touch the out-of-band dimensions, which all have a denominator of their own', () => {
    const h = buildHypothesis(base({ signal: BAND, current: { numerator: 2, denominator: 8 }, baseline: { numerator: 1, denominator: 9 }, drivers: [
      driver('Ca 1', [2, 6], [1, 5], 'shift'), driver('Thợ A', [1, 5], [1, 5], 'master_name'), driver('DINH', [2, 8], [1, 9], 'grade'),
    ] }))
    expect(h.correlated_drivers.map((d) => [d.of, d.baseline_of])).toEqual([[6, 5], [5, 5], [8, 9]])
  })
})

describe('precedingWindow', () => {
  it('is the same number of days right before the window', () => {
    expect(precedingWindow({ from: '2026-11-16', to: '2026-11-30' })).toEqual({ from: '2026-11-01', to: '2026-11-15' })
    expect(precedingWindow({ from: '2026-03-01', to: '2026-03-01' })).toEqual({ from: '2026-02-28', to: '2026-02-28' })
    expect(precedingWindow({ from: '2026-03-01', to: '2026-03-03' })).toEqual({ from: '2026-02-26', to: '2026-02-28' })
  })
})

describe('validateWindow', () => {
  const today = '2026-12-04'
  it('accepts a window of one to 92 whole days ending before today', () => {
    expect(validateWindow('2026-12-03', '2026-12-03', today)).toEqual({ from: '2026-12-03', to: '2026-12-03' })
    expect(MAX_WINDOW_DAYS).toBe(92)
    expect(validateWindow('2026-09-03', '2026-12-03', today)).toEqual({ from: '2026-09-03', to: '2026-12-03' })
  })
  it.each([
    ['missing from', null, '2026-12-01'],
    ['missing to', '2026-12-01', null],
    ['not a date', '2026-12-1', '2026-12-04'],
    ['not a real day', '2026-02-30', '2026-12-04'],
    ['from after to', '2026-12-03', '2026-12-02'],
    ['93 days', '2026-09-02', '2026-12-03'],
    ['ending today', '2026-12-01', '2026-12-04'],
    ['in the future', '2026-12-01', '2026-12-05'],
  ])('refuses %s', (_label, from, to) => {
    expect(() => validateWindow(from, to, today)).toThrow(/ngày|cửa sổ|khoảng/i)
  })
})
