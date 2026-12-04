// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import { IssueQueue, type IssueRow, type IssueSection } from '@/components/features/data-quality/IssueQueue'

const mockRefresh = jest.fn()
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }))

const fetchMock = jest.fn()
global.fetch = fetchMock as never

const ACK_PATH = '/api/data-quality/issues/dq-1/acknowledge'
const RESOLVE_PATH = '/api/data-quality/issues/dq-1/resolve'
const NOTE = 'Nguồn lỗi đã biết, bỏ qua lần này'

const row = (overrides: Partial<IssueRow> = {}): IssueRow => ({
  id: 'dq-1',
  rule_id: 'DQ-VAL-06',
  severity: 'P0_BLOCKER',
  dimension: 'validity',
  source_table: 'core.metric_observations',
  source_record_id: 'rec-1',
  status: 'OPEN',
  exclude_from_kpi: true,
  data_status: 'insufficient_evidence',
  detected_at: '2026-12-03T02:00:00.000Z',
  acknowledged_at: null,
  resolved_at: null,
  resolution_note: null,
  resolution_ref: null,
  detail: [{ label: 'Mã lỗi khi đọc nguồn', value: 'SOURCE_ERROR' }],
  ...overrides,
})

const sections = (items: IssueRow[]): IssueSection[] => [{ key: 'OPEN', title: 'Mục mới, chưa ai nhận', items, nextHref: null }]

const respond = (status: number, body: unknown = {}) => ({ ok: status < 400, status, json: async () => body })

const ack = () => screen.getByRole('button', { name: 'Đã nhận' })
const resolve = () => screen.getByRole('button', { name: 'Đã xử lý' })
const dismiss = () => screen.getByRole('button', { name: 'Bỏ qua' })
const note = () => screen.getByLabelText(/Ghi chú/)
const live = () => document.querySelector('[aria-live="polite"]') as HTMLElement

beforeEach(() => {
  jest.clearAllMocks()
  fetchMock.mockResolvedValue(respond(200, { data: {} }))
})

describe('IssueQueue actions', () => {
  test('"Đã nhận" posts to the acknowledge route with no body text', async () => {
    render(<IssueQueue sections={sections([row()])} emptyText="Chưa có việc cần xử lý" />)
    fireEvent.click(ack())
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith(ACK_PATH, { method: 'POST' })
  })

  test('a note of 9 characters keeps both closing buttons disabled and sends nothing', async () => {
    render(<IssueQueue sections={sections([row()])} emptyText="Chưa có việc cần xử lý" />)
    fireEvent.change(note(), { target: { value: 'abcdefghi' } })
    expect(resolve()).toBeDisabled()
    expect(dismiss()).toBeDisabled()
    fireEvent.click(resolve())
    fireEvent.click(dismiss())
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test('"Bỏ qua" posts outcome DISMISSED with the note and the reference', async () => {
    render(<IssueQueue sections={sections([row()])} emptyText="Chưa có việc cần xử lý" />)
    fireEvent.change(note(), { target: { value: `  ${NOTE}  ` } })
    fireEvent.change(screen.getByLabelText(/Tham chiếu/), { target: { value: 'PHIEU-7' } })
    fireEvent.click(dismiss())
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [path, init] = fetchMock.mock.calls[0]
    expect(path).toBe(RESOLVE_PATH)
    expect(init.method).toBe('POST')
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(JSON.parse(init.body)).toEqual({ outcome: 'DISMISSED', note: NOTE, ref: 'PHIEU-7' })
  })

  test('two clicks in one act send one request', async () => {
    fetchMock.mockReturnValue(new Promise(() => undefined))
    render(<IssueQueue sections={sections([row()])} emptyText="Chưa có việc cần xử lý" />)
    const button = ack()
    act(() => {
      button.click()
      button.click()
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  test('409 DQ_ISSUE_CLOSED shows its sentence and the sentence is still there after the item is re-rendered as closed', async () => {
    fetchMock.mockResolvedValue(respond(409, { error: { code: 'DQ_ISSUE_CLOSED', message: 'Mục này đã được đóng, không sửa được nữa.' } }))
    const { rerender } = render(<IssueQueue sections={sections([row()])} emptyText="Chưa có việc cần xử lý" />)
    fireEvent.change(note(), { target: { value: NOTE } })
    fireEvent.click(resolve())
    const sentence = 'Mục này vừa được đóng ở nơi khác. Danh sách đã được tải lại.'
    expect(await screen.findByText(sentence)).toBeInTheDocument()
    rerender(<IssueQueue sections={[{ key: 'RESOLVED', title: 'Đã xử lý', items: [row({ status: 'RESOLVED', resolution_note: NOTE })], nextHref: null }]} emptyText="x" />)
    expect(screen.getByText(sentence)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Đã xử lý' })).not.toBeInTheDocument()
    expect(live()).toHaveTextContent(sentence)
  })

  test('403 DQ_DISMISS_FORBIDDEN shows its sentence', async () => {
    fetchMock.mockResolvedValue(respond(403, { error: { code: 'DQ_DISMISS_FORBIDDEN', message: 'Chỉ quản lý được bỏ qua mục chặn (P0).' } }))
    render(<IssueQueue sections={sections([row()])} emptyText="Chưa có việc cần xử lý" />)
    fireEvent.change(note(), { target: { value: NOTE } })
    fireEvent.click(dismiss())
    expect(await screen.findByText('Chỉ quản lý được bỏ qua mục chặn (P0).')).toBeInTheDocument()
  })

  test('404 shows its sentence', async () => {
    fetchMock.mockResolvedValue(respond(404, { error: { code: 'NOT_FOUND', message: 'Resource not found' } }))
    render(<IssueQueue sections={sections([row()])} emptyText="Chưa có việc cần xử lý" />)
    fireEvent.click(ack())
    expect(await screen.findByText('Mục này không còn tồn tại hoặc không thuộc HTX của anh/chị. Danh sách đã được tải lại.')).toBeInTheDocument()
  })

  // Turns red if the three buttons lose their aria-label: the house Button hides its text while it spins (visibility), and jsdom applies no CSS.
  test('while a request runs every button keeps its accessible name', async () => {
    fetchMock.mockReturnValue(new Promise(() => undefined))
    render(<IssueQueue sections={sections([row()])} emptyText="Chưa có việc cần xử lý" />)
    fireEvent.change(note(), { target: { value: NOTE } })
    fireEvent.click(ack())
    expect(screen.getByRole('button', { name: 'Đã nhận' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Đã xử lý' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Bỏ qua' })).toBeDisabled()
    expect(ack()).toHaveAttribute('aria-label', 'Đã nhận')
    expect(resolve()).toHaveAttribute('aria-label', 'Đã xử lý')
    expect(dismiss()).toHaveAttribute('aria-label', 'Bỏ qua')
  })

  // Turns red if a control or the counter loses its link to the item's heading or to the note counter.
  test('each control is described by its item heading, and the note is linked to its counter', async () => {
    render(<IssueQueue sections={sections([row()])} emptyText="Chưa có việc cần xử lý" />)
    const heading = document.getElementById('dq-dq-1-rule')
    expect(heading).toHaveTextContent('DQ-VAL-06')
    expect(ack()).toHaveAttribute('aria-describedby', 'dq-dq-1-rule')
    // Round 2: the default fixture carries the mark, so the closing buttons also point at the mark line (before: 'dq-dq-1-rule').
    expect(dismiss()).toHaveAttribute('aria-describedby', `dq-dq-1-rule ${screen.getByText("Đóng mục này sẽ bỏ dấu 'Loại khỏi KPI'.").id}`)
    const described = (note().getAttribute('aria-describedby') ?? '').split(' ')
    expect(described).toContain('dq-dq-1-rule')
    const counter = described.map((id) => document.getElementById(id)).find((el) => el?.textContent === '0/2000')
    expect(counter).toBeDefined()
  })

  // Turns red if a note of 9 characters is counted before trimming, or if the trimmed length is not used.
  test('a note of 9 characters with spaces around it stays disabled', async () => {
    render(<IssueQueue sections={sections([row()])} emptyText="Chưa có việc cần xử lý" />)
    fireEvent.change(note(), { target: { value: '  abcdefghi  ' } })
    expect(resolve()).toBeDisabled()
    expect(dismiss()).toBeDisabled()
    fireEvent.click(dismiss())
    expect(fetchMock).not.toHaveBeenCalled()
  })

  // Turns red if the item's controls unlock on the 200 before the refreshed list arrives.
  test('after a success the item stays locked until the refreshed list arrives', async () => {
    const { rerender } = render(<IssueQueue sections={sections([row()])} emptyText="Chưa có việc cần xử lý" />)
    fireEvent.click(ack())
    await waitFor(() => expect(mockRefresh).toHaveBeenCalled())
    expect(ack()).toBeDisabled()
    expect(ack()).toHaveAttribute('aria-label', 'Đã nhận')
    rerender(<IssueQueue sections={sections([row({ status: 'ACKNOWLEDGED' })])} emptyText="Chưa có việc cần xử lý" />)
    expect(screen.getByRole('button', { name: 'Đã xử lý' })).toBeInTheDocument()
    fireEvent.change(note(), { target: { value: NOTE } })
    expect(resolve()).toBeEnabled()
  })

  // Turns red if a 400 that is not a validation error shows the note sentence, or if the validation error does not.
  test('a validation error shows the note sentence; any other 400 shows the general one', async () => {
    fetchMock.mockResolvedValueOnce(respond(400, { error: { code: 'VALIDATION_ERROR', message: 'Validation Error' } }))
    const first = render(<IssueQueue sections={sections([row()])} emptyText="Chưa có việc cần xử lý" />)
    fireEvent.change(note(), { target: { value: NOTE } })
    fireEvent.click(dismiss())
    expect(await screen.findByText('Ghi chú chưa hợp lệ: cần ít nhất 10 ký tự và không quá 2000 ký tự.')).toBeInTheDocument()
    first.unmount()
    fetchMock.mockResolvedValueOnce(respond(400, { error: { code: 'DATABASE_ERROR', message: 'Database Error' } }))
    render(<IssueQueue sections={sections([row()])} emptyText="Chưa có việc cần xử lý" />)
    fireEvent.change(note(), { target: { value: NOTE } })
    fireEvent.click(dismiss())
    expect(await screen.findByText('Không thực hiện được. Vui lòng thử lại.')).toBeInTheDocument()
  })

  // Turns red if a 401 shows the general sentence instead of asking the manager to sign in again.
  test('401 says to sign in again', async () => {
    fetchMock.mockResolvedValue(respond(401, { error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } }))
    render(<IssueQueue sections={sections([row()])} emptyText="Chưa có việc cần xử lý" />)
    fireEvent.click(ack())
    expect(await screen.findByText('Phiên đăng nhập đã hết. Hãy đăng nhập lại.')).toBeInTheDocument()
  })

  // Turns red if the mark line is missing on an open item that carries the mark, or if it shows on an item without it.
  test('an open item with the mark says that closing clears it, and the closing buttons point at that line', () => {
    const { unmount } = render(<IssueQueue sections={sections([row({ exclude_from_kpi: true })])} emptyText="Chưa có việc cần xử lý" />)
    const line = screen.getByText("Đóng mục này sẽ bỏ dấu 'Loại khỏi KPI'.")
    expect(resolve()).toHaveAttribute('aria-describedby', `dq-dq-1-rule ${line.id}`)
    expect(dismiss()).toHaveAttribute('aria-describedby', `dq-dq-1-rule ${line.id}`)
    unmount()
    render(<IssueQueue sections={sections([row({ exclude_from_kpi: false })])} emptyText="Chưa có việc cần xử lý" />)
    expect(screen.queryByText("Đóng mục này sẽ bỏ dấu 'Loại khỏi KPI'.")).not.toBeInTheDocument()
    expect(resolve()).toHaveAttribute('aria-describedby', 'dq-dq-1-rule')
  })

  // Turns red if a closed item still shows the mark line.
  test('a closed item shows no mark line', () => {
    render(<IssueQueue sections={[{ key: 'RESOLVED', title: 'Đã xử lý', items: [row({ status: 'RESOLVED', exclude_from_kpi: true, resolution_note: NOTE })], nextHref: null }]} emptyText="x" />)
    expect(screen.queryByText("Đóng mục này sẽ bỏ dấu 'Loại khỏi KPI'.")).not.toBeInTheDocument()
  })

  // Turns red if the acknowledge sentence says the list was reloaded before the reload has arrived.
  test('the acknowledge sentence states only what the server confirmed', async () => {
    render(<IssueQueue sections={sections([row()])} emptyText="Chưa có việc cần xử lý" />)
    fireEvent.click(ack())
    expect(await screen.findByText('Đã ghi nhận: mục này đã được nhận.')).toBeInTheDocument()
    expect(screen.queryByText(/Danh sách đã được cập nhật/)).not.toBeInTheDocument()
  })
})
