// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { validateWindow } from '@/domain/anomaly/drilldown'
import { vnDayOf } from '@/domain/shared/local-day'
import {
  comparisonSentence, countSentence, dayText, defaultWindow, percentText, shiftDay, signalsFor, windowProblem,
} from '@/components/features/anomaly-drilldown/drilldown-format'

describe('percentText and comparisonSentence', () => {
  test('a rate is a percentage with one decimal and a decimal comma', () => {
    expect(percentText(0.075)).toBe('7,5%')
    expect(percentText(0.1)).toBe('10,0%')
    expect(percentText(0)).toBe('0,0%')
    expect(percentText(-0.123)).toBe('-12,3%')
    expect(percentText(1.5)).toBe('150,0%')
  })

  test('the comparison is in plain words and in percentage points', () => {
    expect(comparisonSentence(0.075, 0.05)).toBe('Khoảng này cao hơn 2,5 điểm phần trăm so với khoảng trước.')
    expect(comparisonSentence(0.05, 0.075)).toBe('Khoảng này thấp hơn 2,5 điểm phần trăm so với khoảng trước.')
    expect(comparisonSentence(0.05, 0.05)).toBe('Hai khoảng có tỷ lệ như nhau khi làm tròn đến một chữ số thập phân.')
    expect(comparisonSentence(0.0501, 0.05)).toBe('Hai khoảng có tỷ lệ như nhau khi làm tròn đến một chữ số thập phân.')
  })

  test('the counts of each signal are written with their own noun', () => {
    expect(countSentence('ticket.void_rate', 3, 40)).toBe('3 phiếu hủy trên 40 phiếu cân')
    expect(countSentence('batch.out_of_band_rate', 2, 9)).toBe('2 mẻ lệch dải trên 9 mẻ đã xong')
  })
})

describe('Vietnam days', () => {
  // 2026-12-03 18:00 UTC is already 2026-12-04 in Vietnam; the Vietnam day is the rule, whatever zone runs the test.
  const instant = new Date('2026-12-03T18:00:00Z')

  test('the Vietnam day of an instant is not the UTC day when the instant is late in the UTC day', () => {
    expect(vnDayOf(instant)).toBe('2026-12-04')
  })

  test('the default window is the seven whole Vietnam days ending yesterday', () => {
    expect(defaultWindow(vnDayOf(instant))).toEqual({ from: '2026-11-27', to: '2026-12-03' })
  })

  test('day arithmetic and the display format use calendar days only', () => {
    expect(shiftDay('2026-03-01', -1)).toBe('2026-02-28')
    expect(dayText('2026-12-01')).toBe('01/12/2026')
  })

  test('the role signals come from SIGNAL_ROLES', () => {
    expect(signalsFor('manager')).toEqual(['ticket.void_rate', 'batch.out_of_band_rate'])
    expect(signalsFor('accountant')).toEqual(['ticket.void_rate'])
    expect(signalsFor('officer')).toEqual(['batch.out_of_band_rate'])
  })
})

describe('windowProblem mirrors the domain rule the API runs', () => {
  const today = '2026-12-04'
  const cases: [string, string][] = [
    ['2026-11-27', '2026-12-03'],
    ['2026-12-03', '2026-12-03'],
    ['2026-12-03', '2026-12-04'],
    ['2026-12-04', '2026-12-04'],
    ['2026-12-05', '2026-12-05'],
    ['2026-12-03', '2026-11-27'],
    ['2026-02-30', '2026-03-01'],
    ['2026-1-3', '2026-12-03'],
    ['', '2026-12-03'],
    ['2026-01-01', '2026-12-03'],
    ['2026-09-01', '2026-11-30'],
  ]
  test.each(cases)('%s to %s agrees with validateWindow', (from, to) => {
    let apiRefuses = false
    try {
      validateWindow(from || null, to, today)
    } catch {
      apiRefuses = true
    }
    expect(windowProblem(from, to, today) !== null).toBe(apiRefuses)
  })

  test('each broken rule has its own plain sentence', () => {
    expect(windowProblem('2026-12-03', '2026-12-02', today)).toBe('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.')
    expect(windowProblem('2026-01-01', '2026-12-03', today)).toBe('Khoảng ngày tối đa 92 ngày.')
    expect(windowProblem('2026-12-03', '2026-12-04', today)).toBe('Ngày kết thúc phải trước hôm nay: chỉ xem các ngày đã trọn.')
    expect(windowProblem('', '2026-12-03', today)).toBe('Chọn đủ ngày bắt đầu và ngày kết thúc.')
    expect(windowProblem('2026-12-01', '2026-12-03', today)).toBeNull()
  })
})
