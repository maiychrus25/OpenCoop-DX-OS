// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { act, fireEvent, render, screen } from '@testing-library/react'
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

  test('while a request runs every button keeps its accessible name', async () => {
    fetchMock.mockReturnValue(new Promise(() => undefined))
    render(<IssueQueue sections={sections([row()])} emptyText="Chưa có việc cần xử lý" />)
    fireEvent.change(note(), { target: { value: NOTE } })
    fireEvent.click(ack())
    expect(screen.getByRole('button', { name: 'Đã nhận' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Đã xử lý' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Bỏ qua' })).toBeDisabled()
  })
})
