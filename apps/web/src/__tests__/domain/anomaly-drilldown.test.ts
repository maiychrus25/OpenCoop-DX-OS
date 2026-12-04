/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import {
  CLAIM_LEVEL, MAX_WINDOW_DAYS, MIN_SAMPLE, buildHypothesis, precedingWindow, validateWindow,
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
const driver = (value: string | null, current: number, baseline: number, dimension = 'created_by_id'): DriverInput => ({ dimension, value, current, baseline })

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
    const h = buildHypothesis(base({ drivers: [driver('u1', 5, 1)] }))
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
    const h = buildHypothesis(base({ current: { numerator: 3, denominator: 19 }, drivers: [driver('u1', 3, 1)] }))
    expect(h.state).toBe('insufficient_evidence')
    expect(h.data_status).toBe('insufficient_evidence')
    expect(h.observed).toMatchObject({ numerator: 3, denominator: 19, current_value: null, baseline_value: null, baseline_n: 100, baseline_unavailable_reason: 'current_below_minimum_sample' })
    expect(h.correlated_drivers).toEqual([{ dimension: 'created_by_id', value: 'u1', count: 3, baseline_count: 1, share_of_delta: null }])
  })

  it('a zero denominator never divides: counts of zero, no rate, no share', () => {
    const h = buildHypothesis(base({ current: { numerator: 0, denominator: 0 }, baseline: { numerator: 0, denominator: 0 }, drivers: [driver('u1', 0, 0)] }))
    expect(h.state).toBe('insufficient_evidence')
    expect(h.observed).toMatchObject({ numerator: 0, denominator: 0, current_value: null, baseline_value: null, baseline_n: 0 })
    expect(h.correlated_drivers[0].share_of_delta).toBeNull()
    expect(h.verification_action).toBeNull()
  })

  it('a preceding window below the minimum gives a null comparison with the reason and no share', () => {
    const h = buildHypothesis(base({ baseline: { numerator: 1, denominator: 19 }, drivers: [driver('u1', 5, 1)] }))
    expect(h.state).toBe('ok')
    expect(h.observed.current_value).toBe(0.12)
    expect(h.observed.baseline_value).toBeNull()
    expect(h.observed.baseline_n).toBe(19)
    expect(h.observed.baseline_unavailable_reason).toBe('baseline_below_minimum_sample')
    expect(h.correlated_drivers[0]).toMatchObject({ count: 5, baseline_count: 1, share_of_delta: null })
  })

  it('share_of_delta is the driver\'s part of the change in the rate, by integer arithmetic', () => {
    // rate 6/50 = 0.12 against 4/100 = 0.04: the change is 0.08.
    // u1: 5/50 - 1/100 = 0.09; u2: 1/50 - 3/100 = -0.01; 0.09 / 0.08 = 1.125, -0.01 / 0.08 = -0.125
    const h = buildHypothesis(base({ drivers: [driver('u1', 5, 1), driver('u2', 1, 3)] }))
    expect(h.correlated_drivers.map((d) => d.share_of_delta)).toEqual([1.125, -0.125])
    expect(h.correlated_drivers.reduce((s, d) => s + (d.share_of_delta ?? 0), 0)).toBe(1)
  })

  it('a delta of zero gives a null share, not a division by zero', () => {
    const h = buildHypothesis(base({ current: { numerator: 5, denominator: 50 }, baseline: { numerator: 10, denominator: 100 }, drivers: [driver('u1', 5, 10)] }))
    expect(h.observed.current_value).toBe(0.1)
    expect(h.observed.baseline_value).toBe(0.1)
    expect(h.correlated_drivers[0].share_of_delta).toBeNull()
  })

  it('keeps the other bucket as a null value', () => {
    const h = buildHypothesis(base({ drivers: [driver(null, 2, 2, 'void_reason')] }))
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

describe('precedingWindow', () => {
  it('is the same number of days right before the window', () => {
    expect(precedingWindow({ from: '2026-11-16', to: '2026-11-30' })).toEqual({ from: '2026-11-01', to: '2026-11-15' })
    expect(precedingWindow({ from: '2026-03-01', to: '2026-03-01' })).toEqual({ from: '2026-02-28', to: '2026-02-28' })
    expect(precedingWindow({ from: '2026-03-01', to: '2026-03-03' })).toEqual({ from: '2026-02-26', to: '2026-02-28' })
  })
})

describe('validateWindow', () => {
  const today = '2026-12-04'
  it('accepts a window of one to 92 days ending today or before', () => {
    expect(validateWindow('2026-12-04', '2026-12-04', today)).toEqual({ from: '2026-12-04', to: '2026-12-04' })
    expect(MAX_WINDOW_DAYS).toBe(92)
    expect(validateWindow('2026-09-04', '2026-12-04', today)).toEqual({ from: '2026-09-04', to: '2026-12-04' })
  })
  it.each([
    ['missing from', null, '2026-12-01'],
    ['missing to', '2026-12-01', null],
    ['not a date', '2026-12-1', '2026-12-04'],
    ['not a real day', '2026-02-30', '2026-12-04'],
    ['from after to', '2026-12-03', '2026-12-02'],
    ['93 days', '2026-09-03', '2026-12-04'],
    ['in the future', '2026-12-01', '2026-12-05'],
  ])('refuses %s', (_label, from, to) => {
    expect(() => validateWindow(from, to, today)).toThrow(/ngày|cửa sổ|khoảng/i)
  })
})
