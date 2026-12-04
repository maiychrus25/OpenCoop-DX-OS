// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { readFileSync } from 'fs'
import { join } from 'path'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import { AnomalyDrilldownPanel } from '@/components/features/anomaly-drilldown/AnomalyDrilldownPanel'

// The Vietnam day must come from the zone rule, not from the machine. This machine runs at +07, where a browser-local day gives
// the same answer as the Vietnam day, so the local clock is simulated as Los Angeles (UTC-8 in December) for the duration of each
// test. The simulation covers: the local getters of Date, toLocaleDateString and toLocaleString without a zone, and
// Intl.DateTimeFormat without a zone. An explicit zone (the Vietnam day in vnDayOf) is not changed by it. It does NOT cover code
// that reads the process zone through other APIs, and process.env.TZ is not set (a Jest worker ignores it at runtime).
const LOS_ANGELES = 'America/Los_Angeles'
const LOS_ANGELES_OFFSET_MS = -8 * 3600_000
const nativeLocaleDate = Date.prototype.toLocaleDateString
const nativeLocaleString = Date.prototype.toLocaleString
const NativeDateTimeFormat = Intl.DateTimeFormat
const localSpies: jest.SpyInstance[] = []

function simulateLosAngelesLocalClock() {
  const local = (self: Date) => new Date(self.getTime() + LOS_ANGELES_OFFSET_MS)
  localSpies.push(
    jest.spyOn(Date.prototype, 'getDate').mockImplementation(function (this: Date) { return local(this).getUTCDate() }),
    jest.spyOn(Date.prototype, 'getMonth').mockImplementation(function (this: Date) { return local(this).getUTCMonth() }),
    jest.spyOn(Date.prototype, 'getFullYear').mockImplementation(function (this: Date) { return local(this).getUTCFullYear() }),
    jest.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(480),
    jest.spyOn(Date.prototype, 'toLocaleDateString').mockImplementation(function (this: Date, locale?: Parameters<Date['toLocaleDateString']>[0], options?: Intl.DateTimeFormatOptions) {
      return nativeLocaleDate.call(this, locale, { timeZone: LOS_ANGELES, ...options })
    }),
    jest.spyOn(Date.prototype, 'toLocaleString').mockImplementation(function (this: Date, locale?: Parameters<Date['toLocaleString']>[0], options?: Intl.DateTimeFormatOptions) {
      return nativeLocaleString.call(this, locale, { timeZone: LOS_ANGELES, ...options })
    }),
    jest.spyOn(Intl, 'DateTimeFormat').mockImplementation(((locales?: string | string[], options?: Intl.DateTimeFormatOptions) =>
      new NativeDateTimeFormat(locales, { timeZone: LOS_ANGELES, ...options })) as unknown as typeof Intl.DateTimeFormat),
  )
  // Each assertion proves one part of the simulation is in place.
  expect(new Date('2026-12-03T18:00:00Z').getDate()).toBe(3) // 10:00 on 3 December in Los Angeles; Vietnam is on 4 December
  expect(new Date('2026-12-03T18:00:00Z').toLocaleDateString('en-CA')).toBe('2026-12-03')
  expect(new Date('2026-12-03T18:00:00Z').toLocaleString('sv-SE').slice(0, 10)).toBe('2026-12-03')
  expect(new Intl.DateTimeFormat('en-CA').format(new Date('2026-12-03T18:00:00Z'))).toBe('2026-12-03')
}

const fetchMock = jest.fn()
global.fetch = fetchMock as never

const BOTH = ['ticket.void_rate', 'batch.out_of_band_rate'] as const
const WINDOW_ISO = { from: '2026-11-27', to: '2026-12-03' }
const BASELINE_WINDOW = { from: '2026-11-20', to: '2026-11-26', time_zone: 'Asia/Ho_Chi_Minh' }
const VN = { time_zone: 'Asia/Ho_Chi_Minh' }

const driver = (over: Record<string, unknown> = {}) => ({
  dimension: 'created_by_id', value: 'u-1', count: 3, of: 20, rate: 0.15, baseline_count: 1, baseline_of: 19, baseline_rate: 0.053, share_of_delta: null,
  ...over,
})

// The ticket fixture uses only values the API can produce: a person never has a share; a numerator-only dimension has no `of`;
// the rest row ("value: null") exists only when values were cut; hour_of_day and grade_id can carry a share.
const ticketDrivers = [
  driver(),
  driver({ dimension: 'void_reason', value: '(không ghi)', count: 2, of: null, rate: null, baseline_count: 0, baseline_of: null, baseline_rate: null, share_of_delta: 0.2 }),
  driver({ dimension: 'void_reason', value: 'other', count: 1, of: null, rate: null, baseline_count: 0, baseline_of: null, baseline_rate: null, share_of_delta: null }),
  driver({ dimension: 'void_reason', value: null, count: 0, of: null, rate: null, baseline_count: 1, baseline_of: null, baseline_rate: null, share_of_delta: null }),
  driver({ dimension: 'hour_of_day', value: null, count: 1, of: 5, rate: 0.2, baseline_count: 4, baseline_of: 6, baseline_rate: 0.667, share_of_delta: -0.123 }),
  driver({ dimension: 'grade_id', value: 'g-9', count: 1, of: 2, rate: null, baseline_count: 1, baseline_of: 1, baseline_rate: null, share_of_delta: 1.5 }),
]

const ticketOk = (over: Record<string, unknown> = {}) => ({
  hypothesis_id: 'ticket.void_rate:2026-11-27..2026-12-03', kpi_id: 'ticket.void_rate', method_version: 1, htx_profile_id: 'htx-1',
  state: 'ok', data_status: 'synthetic', claim_level: 'diagnostic_correlation_only',
  observed: {
    numerator: 3, denominator: 40, current_value: 0.075, baseline_value: 0.05, baseline_n: 38, baseline_unavailable_reason: null,
    window: { ...WINDOW_ISO, ...VN }, baseline_window: { ...BASELINE_WINDOW },
  },
  correlated_drivers: ticketDrivers,
  confounders: ['Đổi nhân viên cân mới', 'Lỗi mạng làm bấm lại hoặc nhập lại phiếu', 'Cân điện tử chập chờn'],
  evidence_refs: [{ table: 'app_tea.fresh_leaf_tickets', ids: ['tk-1', 'tk-2', 'tk-3'] }],
  verification_action: { title_vi: 'Đối chiếu 3 phiếu hủy với sổ cân tay và xác nhận thao tác người cân', owner_role: 'accountant' },
  ...over,
})

const batchOk = (over: Record<string, unknown> = {}) => ({
  hypothesis_id: 'batch.out_of_band_rate:2026-11-27..2026-12-03', kpi_id: 'batch.out_of_band_rate', method_version: 1, htx_profile_id: 'htx-1',
  state: 'ok', data_status: 'real', claim_level: 'diagnostic_correlation_only',
  observed: {
    numerator: 2, denominator: 9, current_value: 0.222, baseline_value: 0.1, baseline_n: 10, baseline_unavailable_reason: null,
    window: { ...WINDOW_ISO, ...VN }, baseline_window: { ...BASELINE_WINDOW },
  },
  correlated_drivers: [
    driver({ dimension: 'shift', value: 'Ca sáng', count: 2, of: 6, rate: 0.333, baseline_count: 1, baseline_of: 4, baseline_rate: 0.25, share_of_delta: 0.5 }),
    driver({ dimension: 'master_name', value: 'Thợ A', count: 2, of: 6, rate: 0.333, baseline_count: 1, baseline_of: 4, baseline_rate: 0.25, share_of_delta: null }),
    driver({ dimension: 'grade', value: 'Loại 1', count: 2, of: 6, rate: 0.333, baseline_count: 1, baseline_of: 4, baseline_rate: 0.25, share_of_delta: 0.5 }),
  ],
  confounders: ['Mưa ẩm đầu vào làm tăng hao hụt tươi/khô', 'Chưa hiệu chuẩn cân mẻ'],
  evidence_refs: [{ table: 'app_tea.processing_batches', ids: ['bt-1', 'bt-2'] }],
  verification_action: { title_vi: 'Kiểm tra quy trình sao và ghi chú lệch của 2 mẻ lệch dải', owner_role: 'officer' },
  ...over,
})

// Not enough data: the comparison and the share values are hidden; the breakdown, the reading notes, the evidence and the
// verification description still come from the API and are shown.
const insufficientFixture = () => ticketOk({
  state: 'insufficient_evidence', data_status: 'insufficient_evidence',
  observed: {
    numerator: 1, denominator: 4, current_value: null, baseline_value: null, baseline_n: 0, baseline_unavailable_reason: 'current_below_minimum_sample',
    window: { ...WINDOW_ISO, ...VN }, baseline_window: { ...BASELINE_WINDOW },
  },
  correlated_drivers: [driver({ value: 'u-7', count: 1, of: 2, rate: null, baseline_count: 0, baseline_of: 0, baseline_rate: null, share_of_delta: null })],
  evidence_refs: [{ table: 'app_tea.fresh_leaf_tickets', ids: ['tk-9'] }],
})

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => ({ data: body }) })
const failed = (status: number, message?: string) => ({ ok: false, status, json: async () => (message ? { error: { message } } : {}) })

// The API's own sentences are shown as given; they are the only text the forbidden-word search skips.
const VERBATIM = [
  'Đổi nhân viên cân mới', 'Lỗi mạng làm bấm lại hoặc nhập lại phiếu', 'Cân điện tử chập chờn',
  'Đối chiếu 3 phiếu hủy với sổ cân tay và xác nhận thao tác người cân', 'Mưa ẩm đầu vào làm tăng hao hụt tươi/khô', 'Chưa hiệu chuẩn cân mẻ',
  'Kiểm tra quy trình sao và ghi chú lệch của 2 mẻ lệch dải',
]
const FORBIDDEN = /bất thường|nguyên nhân|dự báo|xu hướng|cảnh báo/i

function visibleText(): string {
  let text = document.body.textContent ?? ''
  for (const phrase of VERBATIM) text = text.split(phrase).join('')
  return text
}
/** Every state the screen can be in runs this check over its whole rendered text. */
const expectNoForbiddenWords = () => expect(visibleText()).not.toMatch(FORBIDDEN)

/** The failure box: the alert holding the message. The window alert is always in the tree, so a role query alone is ambiguous. */
async function failureBox(message: string): Promise<HTMLElement> {
  return (await screen.findByText(message)).closest('[role="alert"]') as HTMLElement
}

function pressView() {
  fireEvent.click(screen.getByRole('button', { name: 'Xem' }))
}

beforeEach(() => {
  jest.useFakeTimers({
    now: new Date('2026-12-03T18:00:00Z'), // 2026-12-04 01:00 in Vietnam, 2026-12-03 10:00 in the simulated zone
    doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask'],
  })
  fetchMock.mockReset()
  simulateLosAngelesLocalClock()
})
afterEach(() => {
  localSpies.splice(0).forEach((spy) => spy.mockRestore())
  jest.useRealTimers()
})

describe('the window and the query', () => {
  test('the default window is the seven whole Vietnam days ending yesterday, and the exact query is sent', async () => {
    fetchMock.mockResolvedValueOnce(ok(ticketOk()))
    render(<AnomalyDrilldownPanel signals={BOTH} role="manager" />)
    expect(screen.getByLabelText('Từ ngày')).toHaveValue('2026-11-27')
    expect(screen.getByLabelText('Đến ngày')).toHaveValue('2026-12-03')
    expectNoForbiddenWords()
    pressView()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/anomaly/drilldown?signal=ticket.void_rate&from=2026-11-27&to=2026-12-03')
    expect(await screen.findByRole('heading', { name: 'Tỷ lệ hủy phiếu cân', level: 2 })).toBeInTheDocument()
  })

  test('"to" is the Vietnam day before today, though the browser-local day is one day earlier', () => {
    render(<AnomalyDrilldownPanel signals={BOTH} role="manager" />)
    expect(screen.getByLabelText('Đến ngày')).toHaveValue('2026-12-03')
  })

  test('an instant whose Vietnam day is still the previous day gives the day before', () => {
    jest.setSystemTime(new Date('2026-12-02T20:00:00Z')) // 2026-12-03 03:00 in Vietnam
    render(<AnomalyDrilldownPanel signals={BOTH} role="manager" />)
    expect(screen.getByLabelText('Đến ngày')).toHaveValue('2026-12-02')
    expect(screen.getByLabelText('Từ ngày')).toHaveValue('2026-11-26')
  })

  test('the signal choice is shown when the role reads two signals and hidden when it reads one', () => {
    const { unmount } = render(<AnomalyDrilldownPanel signals={BOTH} role="manager" />)
    expect(screen.getByLabelText('Tín hiệu')).toBeInTheDocument()
    unmount()
    render(<AnomalyDrilldownPanel signals={['ticket.void_rate']} role="accountant" />)
    expect(screen.queryByLabelText('Tín hiệu')).not.toBeInTheDocument()
  })

  test.each([
    ['from after to', '2026-12-03', '2026-12-02', 'Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.'],
    ['more than 92 days', '2026-08-01', '2026-11-30', 'Khoảng ngày tối đa 92 ngày.'],
    ['to is today in Vietnam', '2026-12-01', '2026-12-04', 'Ngày kết thúc phải trước hôm nay: chỉ xem các ngày đã trọn.'],
    ['to is in the future', '2026-12-01', '2026-12-09', 'Ngày kết thúc phải trước hôm nay: chỉ xem các ngày đã trọn.'],
    ['empty day', '', '2026-12-02', 'Chọn đủ ngày bắt đầu và ngày kết thúc.'],
  ])('an invalid window (%s) shows its sentence in a live alert, marks the inputs, and sends nothing', (_name, from, to, sentence) => {
    render(<AnomalyDrilldownPanel signals={BOTH} role="manager" />)
    fireEvent.change(screen.getByLabelText('Từ ngày'), { target: { value: from } })
    fireEvent.change(screen.getByLabelText('Đến ngày'), { target: { value: to } })
    expect(screen.getByRole('alert')).toHaveTextContent(sentence)
    expect(screen.getByLabelText('Từ ngày')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText('Đến ngày')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('button', { name: 'Xem' })).toBeDisabled()
    pressView()
    expect(fetchMock).not.toHaveBeenCalled()
    expectNoForbiddenWords()
  })

  test('a valid window has no sentence, no invalid mark, and the description points at an element that exists', () => {
    render(<AnomalyDrilldownPanel signals={BOTH} role="manager" />)
    const from = screen.getByLabelText('Từ ngày')
    expect(from).not.toHaveAttribute('aria-invalid')
    const describedBy = from.getAttribute('aria-describedby') as string
    expect(document.getElementById(describedBy)).not.toBeNull()
    expect(document.getElementById(describedBy)?.textContent).toBe('')
  })

  test('two submits in the same tick, before React re-renders, send one request', () => {
    fetchMock.mockReturnValueOnce(new Promise(() => undefined))
    const { container } = render(<AnomalyDrilldownPanel signals={BOTH} role="manager" />)
    const form = container.querySelector('form') as HTMLFormElement
    act(() => {
      fireEvent.submit(form)
      fireEvent.submit(form)
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('states', () => {
  test('before the first request a calm line is shown and nothing is fetched', () => {
    render(<AnomalyDrilldownPanel signals={BOTH} role="manager" />)
    expect(screen.getByText(/Chọn tín hiệu và khoảng ngày, rồi bấm Xem/)).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
    expectNoForbiddenWords()
  })

  test('loading is announced by the status region, which exists before and after', async () => {
    fetchMock.mockReturnValueOnce(new Promise(() => undefined))
    render(<AnomalyDrilldownPanel signals={BOTH} role="manager" />)
    expect(screen.getByRole('status').textContent).toBe('')
    pressView()
    expect(screen.getByRole('status')).toHaveTextContent('Đang tải phân tích...')
    expectNoForbiddenWords()
  })

  test('an error shows an alert with retry, and retry sends the same query again', async () => {
    fetchMock.mockResolvedValueOnce(failed(500)).mockResolvedValueOnce(ok(ticketOk()))
    render(<AnomalyDrilldownPanel signals={BOTH} role="manager" />)
    pressView()
    const alert = await failureBox('Không thể tải phân tích. Vui lòng thử lại sau.')
    expect(alert).toHaveTextContent('Không thể tải phân tích')
    expectNoForbiddenWords()
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    expect(await screen.findByText('7,5%')).toBeInTheDocument()
    expect(fetchMock.mock.calls[1][0]).toBe(fetchMock.mock.calls[0][0])
  })

  test('a 400 shows the server sentence as plain text, without a retry', async () => {
    fetchMock.mockResolvedValueOnce(failed(400, 'Khoảng ngày tối đa 92 ngày.'))
    render(<AnomalyDrilldownPanel signals={BOTH} role="manager" />)
    pressView()
    const alert = await failureBox('Khoảng ngày tối đa 92 ngày.')
    expect(alert).toHaveTextContent('Khoảng ngày tối đa 92 ngày.')
    expect(within(alert).queryByRole('button')).not.toBeInTheDocument()
    expectNoForbiddenWords()
  })

  test('a 403 shows the fallback sentence', async () => {
    fetchMock.mockResolvedValueOnce(failed(403))
    render(<AnomalyDrilldownPanel signals={BOTH} role="manager" />)
    pressView()
    expect(await failureBox('Vai của bạn không xem được tín hiệu này.')).toHaveTextContent('Vai của bạn không xem được tín hiệu này.')
    expectNoForbiddenWords()
  })

  test('not_applicable shows one calm line and no figure', async () => {
    fetchMock.mockResolvedValueOnce(ok({ state: 'not_applicable', kpi_id: 'ticket.void_rate' }))
    render(<AnomalyDrilldownPanel signals={BOTH} role="manager" />)
    pressView()
    expect(await screen.findByText(/chưa có dữ liệu chè cho tỷ lệ hủy phiếu cân/)).toBeInTheDocument()
    expect(screen.queryByText(/%/)).not.toBeInTheDocument()
    expectNoForbiddenWords()
  })

  test('insufficient evidence shows the counts, the minimum, the breakdown, the notes, the evidence and the verification, with no comparison', async () => {
    fetchMock.mockResolvedValueOnce(ok(insufficientFixture()))
    render(<AnomalyDrilldownPanel signals={BOTH} role="manager" />)
    pressView()
    expect(await screen.findByText('1 phiếu hủy trên 4 phiếu cân.')).toBeInTheDocument()
    expect(screen.getByText('Cần ít nhất 20 phiếu trong khoảng để tính tỷ lệ.')).toBeInTheDocument()
    expect(screen.getByText('Chưa đủ dữ liệu', { selector: 'p' })).toBeInTheDocument()
    // The comparison and the share values are hidden.
    expect(screen.queryByRole('heading', { name: 'So với khoảng trước' })).not.toBeInTheDocument()
    expect(screen.queryByText(/điểm phần trăm/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Phần trong mức thay đổi: một giá trị/)).not.toBeInTheDocument()
    // The breakdown is shown, with no rate and no share values.
    const table = screen.getByRole('region', { name: 'Theo người cân' })
    expect(within(table).getByRole('rowheader', { name: 'u-7' })).toBeInTheDocument()
    expect(within(table).getAllByText('Chưa đủ dữ liệu').length).toBeGreaterThan(0)
    expect(within(table).getByText('Không tính', { selector: 'td:last-child' })).toBeInTheDocument()
    // The reading notes, the evidence and the verification are shown too.
    expect(screen.getByText('Cân điện tử chập chờn')).toBeInTheDocument()
    expect(screen.getByText('1 phiếu hủy.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Gợi ý việc kiểm chứng' })).toBeInTheDocument()
    expect(visibleText()).not.toMatch(/(^|\s)0([,.]0)?%/)
    expectNoForbiddenWords()
  })

  test('a comparison with no baseline shows the reason, never a zero', async () => {
    fetchMock.mockResolvedValueOnce(ok(ticketOk({
      observed: {
        numerator: 3, denominator: 40, current_value: 0.075, baseline_value: null, baseline_n: 2, baseline_unavailable_reason: 'baseline_below_minimum_sample',
        window: { ...WINDOW_ISO, ...VN }, baseline_window: { ...BASELINE_WINDOW },
      },
    })))
    render(<AnomalyDrilldownPanel signals={BOTH} role="manager" />)
    pressView()
    expect(await screen.findByText('Khoảng trước (20/11/2026 đến 26/11/2026): chỉ có 2 phiếu, dưới mức tối thiểu 20 phiếu, nên chưa so sánh được.')).toBeInTheDocument()
    expect(screen.queryByText(/điểm phần trăm/)).not.toBeInTheDocument()
    expect(visibleText()).not.toMatch(/(^|\s)0([,.]0)?%/)
    expectNoForbiddenWords()
  })
})

describe('the ok state', () => {
  test('the figure, its counts, the comparison and the difference in plain words', async () => {
    fetchMock.mockResolvedValueOnce(ok(ticketOk()))
    render(<AnomalyDrilldownPanel signals={BOTH} role="manager" />)
    pressView()
    expect(await screen.findByText('7,5%')).toBeInTheDocument()
    expect(screen.getByText('3 phiếu hủy trên 40 phiếu cân.')).toBeInTheDocument()
    expect(screen.getByText('Khoảng trước (20/11/2026 đến 26/11/2026): 5,0% trên 38 phiếu.')).toBeInTheDocument()
    expect(screen.getByText('Khoảng này cao hơn 2,5 điểm phần trăm so với khoảng trước.')).toBeInTheDocument()
    expect(screen.getByText('Nguồn số: Dữ liệu mẫu.', { exact: false })).toBeInTheDocument()
    expectNoForbiddenWords()
  })

  test('the ticket breakdown: captions, headers, the rest row, and a share only where the API gives one', async () => {
    fetchMock.mockResolvedValueOnce(ok(ticketOk()))
    render(<AnomalyDrilldownPanel signals={BOTH} role="manager" />)
    pressView()
    await screen.findByText('7,5%')
    const person = screen.getByRole('region', { name: 'Theo người cân' })
    expect(within(person).getByRole('table')).toBeInTheDocument()
    expect(within(person).getAllByRole('columnheader', { name: 'Tỷ lệ' })).toHaveLength(2)
    expect(within(person).getAllByRole('columnheader', { name: 'Phần trong mức thay đổi' })).toHaveLength(1)
    // A person has no share: the column reads "Không tính".
    expect(within(person).getByText('Không tính', { selector: 'td:last-child' })).toBeInTheDocument()
    // A value with a share shows it, as a percentage with one decimal.
    const hour = screen.getByRole('region', { name: 'Theo giờ trong ngày' })
    expect(within(hour).getByRole('rowheader', { name: 'Các giá trị còn lại' })).toBeInTheDocument()
    expect(within(hour).getByText('-12,3%')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Theo phẩm cấp' })).getByText('150,0%')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Theo lý do hủy' })).getByText('20,0%')).toBeInTheDocument()
    expect(screen.getAllByText(/Phần trong mức thay đổi: một giá trị/)).toHaveLength(1)
    expectNoForbiddenWords()
  })

  test('the rows of a numerator-only dimension: no sample of its own, and a value named "other" beside the rest row', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    fetchMock.mockResolvedValueOnce(ok(ticketOk()))
    render(<AnomalyDrilldownPanel signals={BOTH} role="manager" />)
    pressView()
    await screen.findByText('7,5%')
    const reason = screen.getByRole('region', { name: 'Theo lý do hủy' })
    expect(within(reason).getByRole('rowheader', { name: 'other' })).toBeInTheDocument()
    expect(within(reason).getByRole('rowheader', { name: 'Các giá trị còn lại' })).toBeInTheDocument()
    expect(within(reason).getAllByText('Không có mẫu riêng').length).toBeGreaterThan(0)
    expect(consoleError.mock.calls.filter((args) => String(args[0]).includes('key'))).toEqual([])
    consoleError.mockRestore()
  })

  test('a null share is "Không tính", and a row with its own sample under the minimum shows the rate as not enough data', async () => {
    fetchMock.mockResolvedValueOnce(ok(ticketOk({
      correlated_drivers: [driver({ dimension: 'grade_id', value: 'g-2', share_of_delta: null, rate: null, baseline_rate: 0.1 })],
    })))
    render(<AnomalyDrilldownPanel signals={BOTH} role="manager" />)
    pressView()
    await screen.findByText('7,5%')
    const table = screen.getByRole('region', { name: 'Theo phẩm cấp' })
    expect(within(table).getByText('Không tính', { selector: 'td:last-child' })).toBeInTheDocument()
    expect(within(table).getByText('Chưa đủ dữ liệu')).toBeInTheDocument()
    expect(within(table).getByText('10,0%')).toBeInTheDocument()
  })

  test('confounders are listed as given; evidence ids stay hidden until asked for; ticket ids are plain text', async () => {
    fetchMock.mockResolvedValueOnce(ok(ticketOk()))
    render(<AnomalyDrilldownPanel signals={BOTH} role="manager" />)
    pressView()
    await screen.findByText('7,5%')
    expect(screen.getByRole('heading', { name: 'Điều cần lưu ý khi đọc số' })).toBeInTheDocument()
    expect(screen.getByText('Cân điện tử chập chờn')).toBeInTheDocument()
    expect(screen.queryByText('tk-1')).not.toBeInTheDocument()
    expect(screen.getByText('3 phiếu hủy.')).toBeInTheDocument()
    const button = screen.getByRole('button', { name: 'Xem mã bản ghi' })
    expect(button).not.toHaveAttribute('aria-controls')
    fireEvent.click(button)
    expect(button).toHaveAttribute('aria-controls')
    expect(screen.getByText('tk-2')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'tk-2' })).not.toBeInTheDocument()
    expectNoForbiddenWords()
  })

  test('more ids than are listed say so, with the numerator', async () => {
    const ids = Array.from({ length: 50 }, (_, index) => `tk-${index}`)
    fetchMock.mockResolvedValueOnce(ok(ticketOk({
      observed: { numerator: 120, denominator: 300, current_value: 0.4, baseline_value: 0.05, baseline_n: 38, baseline_unavailable_reason: null, window: { ...WINDOW_ISO, ...VN }, baseline_window: { ...BASELINE_WINDOW } },
      evidence_refs: [{ table: 'app_tea.fresh_leaf_tickets', ids }],
    })))
    render(<AnomalyDrilldownPanel signals={BOTH} role="manager" />)
    pressView()
    expect(await screen.findByText('50 mã mới nhất trong 120 phiếu hủy (tối đa 50 mã).')).toBeInTheDocument()
    expectNoForbiddenWords()
  })

  test('the verification block of a manager with no task shows the description and the open button, and no link', async () => {
    fetchMock.mockResolvedValueOnce(ok(ticketOk()))
    render(<AnomalyDrilldownPanel signals={BOTH} role="manager" />)
    pressView()
    await screen.findByText('7,5%')
    const heading = screen.getByRole('heading', { name: 'Gợi ý việc kiểm chứng' })
    const block = heading.closest('section') as HTMLElement
    expect(within(block).getByText('Đối chiếu 3 phiếu hủy với sổ cân tay và xác nhận thao tác người cân')).toBeInTheDocument()
    expect(within(block).getByRole('button', { name: 'Mở việc kiểm chứng' })).toBeInTheDocument()
    expect(within(block).queryByRole('link')).not.toBeInTheDocument()
    expect(block.textContent).not.toMatch(/không tạo việc/)
  })
})

describe('the batch signal', () => {
  test('its captions, noun and labels, its evidence as links to the viewer role page, and the person row has no share', async () => {
    fetchMock.mockResolvedValueOnce(ok(batchOk()))
    render(<AnomalyDrilldownPanel signals={BOTH} role="officer" />)
    expect(screen.getByLabelText('Tín hiệu')).toBeInTheDocument()
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Tín hiệu'), { target: { value: 'batch.out_of_band_rate' } })
    })
    pressView()
    expect(fetchMock.mock.calls[0][0]).toBe('/api/anomaly/drilldown?signal=batch.out_of_band_rate&from=2026-11-27&to=2026-12-03')
    expect(await screen.findByRole('heading', { name: 'Tỷ lệ mẻ sao lệch dải', level: 2 })).toBeInTheDocument()
    expect(screen.getByText('22,2%')).toBeInTheDocument()
    expect(screen.getByText('2 mẻ lệch dải trên 9 mẻ đã xong.')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Theo ca' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Theo thợ sao' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Theo phẩm cấp thành phẩm' })).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Theo ca' })).getByText('50,0%')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Theo thợ sao' })).getByText('Không tính', { selector: 'td:last-child' })).toBeInTheDocument()
    // The evidence is batch records: each id opens its page of the viewer's role.
    fireEvent.click(screen.getByRole('button', { name: 'Xem mã bản ghi' }))
    expect(screen.getByRole('link', { name: 'bt-1' })).toHaveAttribute('href', '/officer/processing/bt-1')
    expect(screen.getByText('2 mẻ lệch dải.')).toBeInTheDocument()
    expect(screen.getByText('Chưa hiệu chuẩn cân mẻ')).toBeInTheDocument()
    expect(screen.getByText('Vai phụ trách gợi ý: cán bộ.', { exact: false })).toBeInTheDocument()
    expectNoForbiddenWords()
  })
})

describe('storage and requests', () => {
  test('the feature source keeps nothing in the browser', () => {
    const dir = join(__dirname, '..', '..', '..', 'components', 'features', 'anomaly-drilldown')
    for (const file of ['AnomalyDrilldownPanel.tsx', 'DrilldownResult.tsx', 'drilldown-format.ts']) {
      expect(readFileSync(join(dir, file), 'utf8')).not.toMatch(/localStorage|sessionStorage|indexedDB|document\.cookie/)
    }
  })

  test('the panel sends one GET per press and nothing else', async () => {
    fetchMock.mockResolvedValueOnce(ok(ticketOk()))
    render(<AnomalyDrilldownPanel signals={BOTH} role="manager" />)
    pressView()
    await screen.findByText('7,5%')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]).toHaveLength(1)
  })
})
