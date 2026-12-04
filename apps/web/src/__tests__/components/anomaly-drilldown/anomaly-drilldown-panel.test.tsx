// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { readFileSync } from 'fs'
import { join } from 'path'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import { AnomalyDrilldownPanel } from '@/components/features/anomaly-drilldown/AnomalyDrilldownPanel'

// The Vietnam day must come from the zone rule, not from the machine. This machine runs at +07, where a local-day implementation
// gives the same answer as the Vietnam day, so the local clock is simulated as Los Angeles (UTC-8 in December): the local getters
// of Date report that day, while the Vietnam day (Intl with an explicit zone) does not change. The first expectation proves the
// simulation is in place, so a green test cannot be a machine-zone pass. Process TZ is not used: a Jest worker ignores it at runtime.
// The same simulation covers toLocaleDateString without a zone, the other way a local day is read (captured before any spy).
const LOS_ANGELES_OFFSET_MS = -8 * 3600_000
const nativeLocaleDate = Date.prototype.toLocaleDateString
const localSpies: jest.SpyInstance[] = []
function simulateLosAngelesLocalClock() {
  const local = (self: Date) => new Date(self.getTime() + LOS_ANGELES_OFFSET_MS)
  localSpies.push(
    jest.spyOn(Date.prototype, 'getDate').mockImplementation(function (this: Date) { return local(this).getUTCDate() }),
    jest.spyOn(Date.prototype, 'getMonth').mockImplementation(function (this: Date) { return local(this).getUTCMonth() }),
    jest.spyOn(Date.prototype, 'getFullYear').mockImplementation(function (this: Date) { return local(this).getUTCFullYear() }),
    jest.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(480),
    jest.spyOn(Date.prototype, 'toLocaleDateString').mockImplementation(function (this: Date, locale?: Parameters<Date['toLocaleDateString']>[0], options?: Intl.DateTimeFormatOptions) {
      return nativeLocaleDate.call(this, locale, { timeZone: 'America/Los_Angeles', ...options })
    }),
  )
  expect(new Date('2026-12-03T18:00:00Z').getDate()).toBe(3) // 10:00 on 3 December in Los Angeles; Vietnam is on 4 December
  expect(new Date('2026-12-03T18:00:00Z').toLocaleDateString('en-CA')).toBe('2026-12-03')
}

const fetchMock = jest.fn()
global.fetch = fetchMock as never

const BOTH = ['ticket.void_rate', 'batch.out_of_band_rate'] as const
const WINDOW_ISO = { from: '2026-11-27', to: '2026-12-03' }

const driver = (over: Record<string, unknown> = {}) => ({
  dimension: 'created_by_id', value: 'u-1', count: 3, of: 20, rate: 0.15, baseline_count: 1, baseline_of: 19, baseline_rate: 0.053, share_of_delta: 0.6,
  ...over,
})

const ticketOk = (over: Record<string, unknown> = {}) => ({
  hypothesis_id: 'ticket.void_rate:2026-11-27..2026-12-03', kpi_id: 'ticket.void_rate', method_version: 1, htx_profile_id: 'htx-1',
  state: 'ok', data_status: 'synthetic', claim_level: 'diagnostic_correlation_only',
  observed: {
    numerator: 3, denominator: 40, current_value: 0.075, baseline_value: 0.05, baseline_n: 38, baseline_unavailable_reason: null,
    window: { ...WINDOW_ISO, time_zone: 'Asia/Ho_Chi_Minh' }, baseline_window: { from: '2026-11-20', to: '2026-11-26', time_zone: 'Asia/Ho_Chi_Minh' },
  },
  correlated_drivers: [
    driver(),
    driver({ dimension: 'void_reason', value: '(không ghi)', count: 2, of: null, rate: null, baseline_count: 0, baseline_of: null, baseline_rate: null, share_of_delta: null }),
    driver({ dimension: 'hour_of_day', value: null, count: 1, of: 5, rate: 0.2, baseline_count: 4, baseline_of: 6, baseline_rate: 0.667, share_of_delta: -0.123 }),
    driver({ dimension: 'grade_id', value: 'g-9', count: 1, of: 2, rate: null, baseline_count: 1, baseline_of: 1, baseline_rate: null, share_of_delta: 1.5 }),
  ],
  confounders: ['Đổi nhân viên cân mới', 'Lỗi mạng làm bấm lại hoặc nhập lại phiếu', 'Cân điện tử chập chờn'],
  evidence_refs: [{ table: 'app_tea.fresh_leaf_tickets', ids: ['tk-1', 'tk-2', 'tk-3'] }],
  verification_action: { title_vi: 'Đối chiếu 3 phiếu hủy với sổ cân tay và xác nhận thao tác người cân', owner_role: 'accountant' },
  ...over,
})

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => ({ data: body }) })
const failed = (status: number, message?: string) => ({ ok: false, status, json: async () => (message ? { error: { message } } : {}) })

// The API's own sentences are shown as given; they are the only text the forbidden-word search skips.
const VERBATIM = ['Đổi nhân viên cân mới', 'Lỗi mạng làm bấm lại hoặc nhập lại phiếu', 'Cân điện tử chập chờn', 'Đối chiếu 3 phiếu hủy với sổ cân tay và xác nhận thao tác người cân']
const FORBIDDEN = /bất thường|nguyên nhân|dự báo|xu hướng|cảnh báo/i

function visibleText(): string {
  let text = document.body.textContent ?? ''
  for (const phrase of VERBATIM) text = text.split(phrase).join('')
  return text
}

function pressView() {
  fireEvent.click(screen.getByRole('button', { name: 'Xem' }))
}

beforeEach(() => {
  jest.useFakeTimers({
    now: new Date('2026-12-03T18:00:00Z'), // 2026-12-04 01:00 in Vietnam, 2026-12-03 10:00 in the test zone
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
    render(<AnomalyDrilldownPanel signals={BOTH} />)
    expect(screen.getByLabelText('Từ ngày')).toHaveValue('2026-11-27')
    expect(screen.getByLabelText('Đến ngày')).toHaveValue('2026-12-03')
    pressView()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/anomaly/drilldown?signal=ticket.void_rate&from=2026-11-27&to=2026-12-03')
    expect(await screen.findByRole('heading', { name: 'Tỷ lệ hủy phiếu cân', level: 2 })).toBeInTheDocument()
  })

  test('a UTC day one behind the Vietnam day is not used for "to" (instant late in the UTC day)', () => {
    render(<AnomalyDrilldownPanel signals={BOTH} />)
    // A local-day implementation in this zone would give 2026-12-02 here.
    expect(screen.getByLabelText('Đến ngày')).toHaveValue('2026-12-03')
  })

  test('an instant whose Vietnam day is still the previous day gives the day before', () => {
    jest.setSystemTime(new Date('2026-12-02T20:00:00Z')) // 2026-12-03 03:00 in Vietnam
    render(<AnomalyDrilldownPanel signals={BOTH} />)
    expect(screen.getByLabelText('Đến ngày')).toHaveValue('2026-12-02')
    expect(screen.getByLabelText('Từ ngày')).toHaveValue('2026-11-26')
  })

  test('the signal choice is shown when the role reads two signals and hidden when it reads one', () => {
    const { unmount } = render(<AnomalyDrilldownPanel signals={BOTH} />)
    expect(screen.getByLabelText('Tín hiệu')).toBeInTheDocument()
    unmount()
    render(<AnomalyDrilldownPanel signals={['ticket.void_rate']} />)
    expect(screen.queryByLabelText('Tín hiệu')).not.toBeInTheDocument()
  })

  test.each([
    ['from after to', '2026-12-03', '2026-12-02', 'Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.'],
    ['more than 92 days', '2026-08-01', '2026-11-30', 'Khoảng ngày tối đa 92 ngày.'],
    ['to is today in Vietnam', '2026-12-01', '2026-12-04', 'Ngày kết thúc phải trước hôm nay: chỉ xem các ngày đã trọn.'],
    ['to is in the future', '2026-12-01', '2026-12-09', 'Ngày kết thúc phải trước hôm nay: chỉ xem các ngày đã trọn.'],
    ['empty day', '', '2026-12-02', 'Chọn đủ ngày bắt đầu và ngày kết thúc.'],
  ])('an invalid window (%s) shows its sentence and sends nothing', (_name, from, to, sentence) => {
    render(<AnomalyDrilldownPanel signals={BOTH} />)
    fireEvent.change(screen.getByLabelText('Từ ngày'), { target: { value: from } })
    fireEvent.change(screen.getByLabelText('Đến ngày'), { target: { value: to } })
    expect(screen.getByText(sentence)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Xem' })).toBeDisabled()
    pressView()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test('a second press while loading is ignored and a stale answer never replaces the one shown', async () => {
    let finish: (value: unknown) => void = () => undefined
    fetchMock.mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
    render(<AnomalyDrilldownPanel signals={BOTH} />)
    pressView()
    pressView()
    fireEvent.click(screen.getByRole('button', { name: 'Xem' }))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('status')).toHaveTextContent('Đang tải phân tích...')
    await act(async () => finish(ok(ticketOk())))
    expect(await screen.findByText('7,5%')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('states', () => {
  test('before the first request a calm line is shown and nothing is fetched', () => {
    render(<AnomalyDrilldownPanel signals={BOTH} />)
    expect(screen.getByText(/Chọn tín hiệu và khoảng ngày, rồi bấm Xem/)).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test('an error shows an alert with retry, and retry sends the same query again', async () => {
    fetchMock.mockResolvedValueOnce(failed(500)).mockResolvedValueOnce(ok(ticketOk()))
    render(<AnomalyDrilldownPanel signals={BOTH} />)
    pressView()
    expect(await screen.findByRole('alert')).toHaveTextContent('Không thể tải phân tích')
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    expect(await screen.findByText('7,5%')).toBeInTheDocument()
    expect(fetchMock.mock.calls[1][0]).toBe(fetchMock.mock.calls[0][0])
  })

  test('a 400 shows the server sentence as plain text, without a retry', async () => {
    fetchMock.mockResolvedValueOnce(failed(400, 'Khoảng ngày tối đa 92 ngày.'))
    render(<AnomalyDrilldownPanel signals={BOTH} />)
    pressView()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Khoảng ngày tối đa 92 ngày.')
    expect(within(alert).queryByRole('button')).not.toBeInTheDocument()
  })

  test('a 403 shows the fallback sentence', async () => {
    fetchMock.mockResolvedValueOnce(failed(403))
    render(<AnomalyDrilldownPanel signals={BOTH} />)
    pressView()
    expect(await screen.findByRole('alert')).toHaveTextContent('Vai của bạn không xem được tín hiệu này.')
  })

  test('not_applicable shows one calm line and no figure', async () => {
    fetchMock.mockResolvedValueOnce(ok({ state: 'not_applicable', kpi_id: 'ticket.void_rate' }))
    render(<AnomalyDrilldownPanel signals={BOTH} />)
    pressView()
    expect(await screen.findByText(/chưa có dữ liệu chè cho tỷ lệ hủy phiếu cân/)).toBeInTheDocument()
    expect(screen.queryByText(/%/)).not.toBeInTheDocument()
  })

  test('insufficient evidence shows the counts and the minimum sample, never 0 and never a comparison', async () => {
    fetchMock.mockResolvedValueOnce(ok(ticketOk({
      state: 'insufficient_evidence', data_status: 'insufficient_evidence',
      observed: {
        numerator: 1, denominator: 4, current_value: null, baseline_value: null, baseline_n: 0, baseline_unavailable_reason: 'current_below_minimum_sample',
        window: { ...WINDOW_ISO, time_zone: 'Asia/Ho_Chi_Minh' }, baseline_window: { from: '2026-11-20', to: '2026-11-26', time_zone: 'Asia/Ho_Chi_Minh' },
      },
      correlated_drivers: [], evidence_refs: [{ table: 'app_tea.fresh_leaf_tickets', ids: [] }], verification_action: null,
    })))
    render(<AnomalyDrilldownPanel signals={BOTH} />)
    pressView()
    expect(await screen.findByText('1 phiếu hủy trên 4 phiếu cân.')).toBeInTheDocument()
    expect(screen.getByText('Cần ít nhất 20 phiếu trong khoảng để tính tỷ lệ.')).toBeInTheDocument()
    expect(screen.getAllByText('Chưa đủ dữ liệu').length).toBeGreaterThan(0)
    expect(screen.queryByText(/điểm phần trăm/)).not.toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(visibleText()).not.toMatch(/0([,.]0)?%/)
  })

  test('a comparison with no baseline shows the reason, never a zero', async () => {
    fetchMock.mockResolvedValueOnce(ok(ticketOk({
      observed: {
        numerator: 3, denominator: 40, current_value: 0.075, baseline_value: null, baseline_n: 2, baseline_unavailable_reason: 'baseline_below_minimum_sample',
        window: { ...WINDOW_ISO, time_zone: 'Asia/Ho_Chi_Minh' }, baseline_window: { from: '2026-11-20', to: '2026-11-26', time_zone: 'Asia/Ho_Chi_Minh' },
      },
    })))
    render(<AnomalyDrilldownPanel signals={BOTH} />)
    pressView()
    expect(await screen.findByText('Khoảng trước (20/11/2026 đến 26/11/2026): chỉ có 2 phiếu, dưới mức tối thiểu 20 phiếu, nên chưa so sánh được.')).toBeInTheDocument()
    expect(screen.queryByText(/điểm phần trăm/)).not.toBeInTheDocument()
    expect(visibleText()).not.toMatch(/(^|\s)0([,.]0)?%/)
  })
})

describe('the ok state', () => {
  test('the figure, its counts, the comparison and the difference in plain words', async () => {
    fetchMock.mockResolvedValueOnce(ok(ticketOk()))
    render(<AnomalyDrilldownPanel signals={BOTH} />)
    pressView()
    expect(await screen.findByText('7,5%')).toBeInTheDocument()
    expect(screen.getByText('3 phiếu hủy trên 40 phiếu cân.')).toBeInTheDocument()
    expect(screen.getByText('Khoảng trước (20/11/2026 đến 26/11/2026): 5,0% trên 38 phiếu')).toBeInTheDocument()
    expect(screen.getByText('Khoảng này cao hơn 2,5 điểm phần trăm so với khoảng trước.')).toBeInTheDocument()
    expect(screen.getByText('Nguồn số: Dữ liệu mẫu.', { exact: false })).toBeInTheDocument()
  })

  test('the breakdown tables: captions, headers, the rest row, and shares in every shape', async () => {
    fetchMock.mockResolvedValueOnce(ok(ticketOk()))
    render(<AnomalyDrilldownPanel signals={BOTH} />)
    pressView()
    await screen.findByText('7,5%')
    const table = screen.getByRole('table', { name: 'Theo người cân' })
    expect(within(table).getAllByRole('columnheader', { name: 'Tỷ lệ' })).toHaveLength(2)
    expect(within(table).getByRole('columnheader', { name: 'Phần trong mức thay đổi' })).toBeInTheDocument()
    expect(within(table).getByText('60,0%')).toBeInTheDocument()
    expect(within(table).getByText('15,0%')).toBeInTheDocument()
    const rest = screen.getByRole('region', { name: 'Theo giờ trong ngày' })
    expect(within(rest).getByRole('rowheader', { name: 'Các giá trị còn lại' })).toBeInTheDocument()
    expect(within(rest).getByText('-12,3%')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Theo phẩm cấp' })).getByText('150,0%')).toBeInTheDocument()
    const reason = screen.getByRole('region', { name: 'Theo lý do hủy' })
    expect(within(reason).getAllByText('Không có mẫu riêng').length).toBeGreaterThan(0)
    expect(within(reason).getAllByText('Không tính').length).toBeGreaterThan(0)
  })

  test('a null share is "Không tính", and a row with its own sample under the minimum shows the rate as not enough data', async () => {
    fetchMock.mockResolvedValueOnce(ok(ticketOk({
      correlated_drivers: [driver({ dimension: 'master_name', share_of_delta: null, rate: null, baseline_rate: 0.1 })],
    })))
    render(<AnomalyDrilldownPanel signals={BOTH} />)
    pressView()
    await screen.findByText('7,5%')
    const table = screen.getByRole('region', { name: 'Theo thợ sao' })
    expect(within(table).getByText('Không tính')).toBeInTheDocument()
    expect(within(table).getByText('Chưa đủ dữ liệu')).toBeInTheDocument()
  })

  test('the rule note appears once above the tables, and the forbidden words are absent from the whole screen', async () => {
    fetchMock.mockResolvedValueOnce(ok(ticketOk()))
    render(<AnomalyDrilldownPanel signals={BOTH} />)
    pressView()
    await screen.findByText('7,5%')
    expect(screen.getAllByText(/Phần trong mức thay đổi: một giá trị/)).toHaveLength(1)
    expect(visibleText()).not.toMatch(FORBIDDEN)
  })

  test('confounders are listed as given; evidence ids stay hidden until asked for', async () => {
    fetchMock.mockResolvedValueOnce(ok(ticketOk()))
    render(<AnomalyDrilldownPanel signals={BOTH} />)
    pressView()
    await screen.findByText('7,5%')
    expect(screen.getByRole('heading', { name: 'Điều cần lưu ý khi đọc số' })).toBeInTheDocument()
    expect(screen.getByText('Cân điện tử chập chờn')).toBeInTheDocument()
    expect(screen.queryByText('tk-1')).not.toBeInTheDocument()
    expect(screen.getByText('3 mã bản ghi, Phiếu cân.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Xem mã bản ghi' }))
    expect(screen.getByText('tk-2')).toBeInTheDocument()
  })

  test('the verification block describes the action with no button and no link', async () => {
    fetchMock.mockResolvedValueOnce(ok(ticketOk()))
    render(<AnomalyDrilldownPanel signals={BOTH} />)
    pressView()
    await screen.findByText('7,5%')
    const heading = screen.getByRole('heading', { name: 'Gợi ý việc kiểm chứng' })
    const block = heading.closest('section') as HTMLElement
    expect(within(block).getByText('Đối chiếu 3 phiếu hủy với sổ cân tay và xác nhận thao tác người cân')).toBeInTheDocument()
    expect(within(block).queryByRole('button')).not.toBeInTheDocument()
    expect(within(block).queryByRole('link')).not.toBeInTheDocument()
    expect(within(block).getByText(/màn hình này không tạo việc/)).toBeInTheDocument()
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
    render(<AnomalyDrilldownPanel signals={BOTH} />)
    pressView()
    await screen.findByText('7,5%')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]).toHaveLength(1)
  })
})
