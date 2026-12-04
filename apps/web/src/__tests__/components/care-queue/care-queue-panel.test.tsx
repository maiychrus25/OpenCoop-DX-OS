// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import { CareQueuePanel } from '@/components/features/care-queue/CareQueuePanel'
import type { CareTicket, TicketSummary } from '@/components/features/care-queue/types'

const fetchJsonMock = jest.fn()
jest.mock('@/lib/api/fetch-json', () => ({
  fetchJson: (...args: unknown[]) => fetchJsonMock(...args),
  LOAD_FAILED_MESSAGE: 'Không thể tải dữ liệu. Vui lòng thử lại sau.',
}))
const fetchMock = jest.fn()
global.fetch = fetchMock as never

const LOAD_FAILED = 'Không thể tải dữ liệu. Vui lòng thử lại sau.'
const OWNER_ID = 'u-owner'
const clock = { state: 'on_track' as const, elapsedMinutes: 30, targetMinutes: 240 }

/** Fields the API never sends. Every fixture carries them, so a screen that rendered one would fail the rendered-text search. */
const NOT_IN_CONTRACT = { channelUserId: '84912345678', phone: '0912345678' }

function ticket(overrides: Partial<CareTicket> = {}): CareTicket {
  return {
    ...NOT_IN_CONTRACT,
    id: 'ticket-1',
    sessionId: '5f1c2a3e-0000-4000-8000-0000000000a1',
    status: 'open',
    ownerUserId: OWNER_ID,
    ownerName: 'An',
    openedAt: '2026-12-03T17:30:00.000Z',
    closedAt: null,
    closeKind: null,
    pausedAt: null,
    topic: 'complaint',
    channel: 'telegram',
    customerLabel: 'Khách #a1',
    sla: { response: clock, resolution: { ...clock, elapsedMinutes: 200, state: 'warning' } },
    csat: { askedAt: null, score: null },
    dataStatus: 'real',
    ...overrides,
  }
}

const SUMMARY: TicketSummary = {
  open: 3,
  byTopic: { complaint: 2, health: 0, needs_human: 1, timeout: 0, guard_refused: 0, send_failed: 0, staff_takeover: 0, none: 0 },
  sla: { response: { warning: 1, breached: 0 }, resolution: { warning: 0, breached: 2 } },
  scanned: 3,
  partial: false,
  dataStatus: 'real',
}

let list: { items: CareTicket[]; nextCursor: string | null } = { items: [], nextCursor: null }
let summaryBody: TicketSummary = SUMMARY

beforeEach(() => {
  jest.clearAllMocks()
  list = { items: [ticket()], nextCursor: null }
  summaryBody = SUMMARY
  fetchJsonMock.mockImplementation((url: string) => (url.includes('/summary') ? Promise.resolve({ data: summaryBody }) : Promise.resolve({ data: list })))
})

const respond = (status: number, body: unknown = { data: { ok: true } }) => ({ ok: status < 400, status, json: async () => body })
const refusal = (code: string) => respond(code === 'REASON_CODE_REQUIRED' ? 422 : 409, { error: { code, message: 'x' } })
const listUrls = () => fetchJsonMock.mock.calls.map((call) => call[0] as string).filter((url) => url.startsWith('/api/care/tickets?'))

/** The element of one ticket, so a word that also sits in the summary or a filter is looked for only on the card. */
const card = (id: string) => document.querySelector<HTMLElement>(`[data-ticket-id="${id}"]`) as HTMLElement

function renderPanel(role: 'manager' | 'officer' = 'manager', viewerId = OWNER_ID) {
  return render(<CareQueuePanel role={role} viewerId={viewerId} />)
}

/** Waits for the first list and the summary to be on screen. */
async function settled() {
  await screen.findByText('Khách #a1')
  await screen.findByText(/phiếu đang mở/)
}

describe('summary strip', () => {
  test('only topics with a count above zero are listed, with the open total', async () => {
    renderPanel()
    await settled()
    const chips = screen.getByRole('list', { name: 'Phiếu đang mở theo chủ đề' })
    expect(within(chips).getByText('Khiếu nại')).toBeInTheDocument()
    expect(within(chips).getByText('Cần người hỗ trợ')).toBeInTheDocument()
    expect(within(chips).queryByText('Sức khoẻ')).not.toBeInTheDocument()
    expect(within(chips).queryByText('Chưa có chủ đề')).not.toBeInTheDocument()
    expect(screen.getByText('phiếu đang mở').parentElement).toHaveTextContent('3')
  })

  test('both clocks are counted separately, with their words', async () => {
    renderPanel()
    await settled()
    expect(screen.getByText('Hạn phản hồi: 1 sắp quá hạn, 0 quá hạn')).toBeInTheDocument()
    expect(screen.getByText('Hạn giải quyết: 0 sắp quá hạn, 2 quá hạn')).toBeInTheDocument()
  })

  test('partial true shows the line about the 500 oldest open tickets', async () => {
    summaryBody = { ...SUMMARY, partial: true }
    renderPanel()
    await settled()
    expect(await screen.findByText('Chỉ tính trên 500 phiếu mở cũ nhất.')).toBeInTheDocument()
  })

  test('partial false shows no such line', async () => {
    renderPanel()
    await settled()
    expect(screen.queryByText(/500 phiếu/)).not.toBeInTheDocument()
  })

  test('a failed summary shows its own error with retry and the list stays', async () => {
    fetchJsonMock.mockImplementation((url: string) => (url.includes('/summary') ? Promise.reject(new Error('x')) : Promise.resolve({ data: list })))
    renderPanel()
    expect(await screen.findByText('Không tải được tổng hợp. Vui lòng thử lại.')).toBeInTheDocument()
    expect(await screen.findByText('Khách #a1')).toBeInTheDocument()
    fetchJsonMock.mockImplementation((url: string) => (url.includes('/summary') ? Promise.resolve({ data: SUMMARY }) : Promise.resolve({ data: list })))
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    expect(await screen.findByText(/phiếu đang mở/)).toBeInTheDocument()
  })
})

describe('queue filters and their query strings', () => {
  test('the first read is open tickets with no other parameter', async () => {
    renderPanel()
    await settled()
    expect(listUrls()[0]).toBe('/api/care/tickets?status=open')
  })

  test('status closed, topic none and the own-tickets box each change the query and read again from the first page', async () => {
    renderPanel()
    await settled()
    fireEvent.change(screen.getByLabelText(/^Trạng thái/), { target: { value: 'closed' } })
    await waitFor(() => expect(listUrls().at(-1)).toBe('/api/care/tickets?status=closed'))
    fireEvent.change(screen.getByLabelText(/^Chủ đề/), { target: { value: 'none' } })
    await waitFor(() => expect(listUrls().at(-1)).toBe('/api/care/tickets?status=closed&topic=none'))
    fireEvent.click(screen.getByLabelText('Chỉ phiếu của tôi'))
    await waitFor(() => expect(listUrls().at(-1)).toBe('/api/care/tickets?status=closed&topic=none&owner=me'))
  })

  test('a clock filter forces the open status: the status control shows open and is disabled, and the request says open', async () => {
    renderPanel()
    await settled()
    fireEvent.change(screen.getByLabelText(/^Trạng thái/), { target: { value: 'closed' } })
    await waitFor(() => expect(listUrls().at(-1)).toBe('/api/care/tickets?status=closed'))
    fireEvent.change(screen.getByLabelText(/^Hạn/), { target: { value: 'breached' } })
    await waitFor(() => expect(listUrls().at(-1)).toBe('/api/care/tickets?status=open&sla=breached'))
    const status = screen.getByLabelText(/^Trạng thái/) as HTMLSelectElement
    expect(status.value).toBe('open')
    expect(status).toBeDisabled()
    expect(screen.getByText(/nên trạng thái đặt thành Đang mở/)).toBeInTheDocument()
  })

  test('the clock filter reset to all frees the status control again', async () => {
    renderPanel()
    await settled()
    fireEvent.change(screen.getByLabelText(/^Hạn/), { target: { value: 'warning' } })
    await waitFor(() => expect(screen.getByLabelText(/^Trạng thái/)).toBeDisabled())
    fireEvent.change(screen.getByLabelText(/^Hạn/), { target: { value: '' } })
    await waitFor(() => expect(screen.getByLabelText(/^Trạng thái/)).not.toBeDisabled())
    expect(listUrls().at(-1)).toBe('/api/care/tickets?status=open')
  })
})

describe('Xem thêm', () => {
  test('sends the cursor it received and is hidden when nextCursor is null', async () => {
    list = { items: [ticket()], nextCursor: '50' }
    renderPanel()
    await settled()
    list = { items: [ticket({ id: 'ticket-2', customerLabel: 'Khách #b2' })], nextCursor: null }
    fireEvent.click(screen.getByRole('button', { name: 'Xem thêm' }))
    expect(await screen.findByText('Khách #b2')).toBeInTheDocument()
    expect(listUrls().at(-1)).toBe('/api/care/tickets?status=open&cursor=50')
    expect(screen.queryByRole('button', { name: 'Xem thêm' })).not.toBeInTheDocument()
    expect(screen.getByText('Khách #a1')).toBeInTheDocument()
  })

  test('a page can be empty while nextCursor is set: the line about the scanned part and the button', async () => {
    list = { items: [], nextCursor: '500' }
    renderPanel()
    expect(await screen.findByText('Chưa thấy phiếu phù hợp trong phần đã quét.')).toBeInTheDocument()
    expect(screen.queryByText('Chưa có phiếu nào với bộ lọc này.')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Xem thêm' })).toBeInTheDocument()
  })

  test('an empty page with no cursor is the calm empty line', async () => {
    list = { items: [], nextCursor: null }
    renderPanel()
    expect(await screen.findByText('Chưa có phiếu nào với bộ lọc này.')).toBeInTheDocument()
  })
})

describe('the ticket card', () => {
  test('every ticket shows two clocks, each with its state in words and its minutes with the unit', async () => {
    renderPanel()
    await settled()
    expect(screen.getByText('Hạn phản hồi')).toBeInTheDocument()
    expect(screen.getByText('Hạn giải quyết')).toBeInTheDocument()
    expect(within(card('ticket-1')).getByText('Trong hạn', { selector: 'span' })).toBeInTheDocument()
    expect(within(card('ticket-1')).getByText('Sắp quá hạn', { selector: 'span' })).toBeInTheDocument()
    expect(screen.getByText('đã dùng 30 / 240 phút làm việc')).toBeInTheDocument()
    expect(screen.getByText('đã dùng 200 / 240 phút làm việc')).toBeInTheDocument()
  })

  test.each([
    ['on_track', 'Trong hạn'],
    ['warning', 'Sắp quá hạn'],
    ['breached', 'Quá hạn'],
    ['met', 'Đạt'],
    ['paused', 'Đang tạm dừng'],
    ['not_applicable', 'Không áp dụng'],
  ])('clock state %s reads "%s"', async (state, word) => {
    list = { items: [ticket({ sla: { response: { ...clock, state: state as never }, resolution: { ...clock, state: state === 'paused' ? 'met' : 'paused' } } })], nextCursor: null }
    renderPanel()
    await settled()
    expect(within(card('ticket-1')).getByText(word, { selector: 'span' })).toBeInTheDocument()
  })

  test('a missing satisfaction score says so and is never 0', async () => {
    list = { items: [ticket({ csat: { askedAt: null, score: null } }), ticket({ id: 't2', customerLabel: 'Khách #c3', csat: { askedAt: null, score: 4 } })], nextCursor: null }
    renderPanel()
    await settled()
    expect(screen.getByText('Chưa có đánh giá')).toBeInTheDocument()
    expect(screen.getByText('Đánh giá: 4 / 5')).toBeInTheDocument()
    expect(screen.queryByText(/Đánh giá: 0/)).not.toBeInTheDocument()
  })

  test.each([
    [null, 'Chưa có chủ đề'],
    ['health', 'Sức khoẻ'],
    ['guard_refused', 'AI từ chối trả lời'],
    ['send_failed', 'Gửi tin lỗi'],
    ['timeout', 'Chờ quá lâu'],
    ['staff_takeover', 'Cán bộ tiếp nhận'],
  ])('topic %s reads "%s"', async (topic, word) => {
    list = { items: [ticket({ topic: topic as never })], nextCursor: null }
    renderPanel()
    await settled()
    expect(screen.getByText(`Chủ đề: ${word}`)).toBeInTheDocument()
  })

  test.each([
    ['real', 'Số thật'],
    ['synthetic', 'Dữ liệu mẫu'],
    ['insufficient_evidence', 'Chưa đủ dữ liệu'],
    [null, 'Chưa đủ dữ liệu'],
  ])('data status %s reads "%s"', async (status, word) => {
    list = { items: [ticket({ dataStatus: status as never })], nextCursor: null }
    renderPanel()
    await settled()
    expect(within(card('ticket-1')).getByText(`Dữ liệu: ${word}`)).toBeInTheDocument()
  })

  test('the opened time is shown in Vietnam time, whatever the browser zone', async () => {
    // 2026-12-03 17:30 UTC is 00:30 on 04/12/2026 in Vietnam. The local Date getters are replaced, so a browser-local reading would fail on any machine.
    const names = ['getHours', 'getMinutes', 'getDate', 'getDay', 'getMonth', 'getFullYear', 'getTimezoneOffset'] as const
    const spies = names.map((name) => jest.spyOn(Date.prototype, name).mockReturnValue(3))
    try {
      renderPanel()
      await settled()
      expect(screen.getByText('Mở lúc 00:30 04/12/2026')).toBeInTheDocument()
    } finally {
      spies.forEach((spy) => spy.mockRestore())
    }
  })

  test('a closed ticket also shows its closed time in Vietnam time', async () => {
    list = { items: [ticket({ status: 'closed', closeKind: 'resolved', closedAt: '2026-12-03T17:30:00.000Z' })], nextCursor: null }
    renderPanel()
    await settled()
    expect(screen.getByText('Đóng lúc 00:30 04/12/2026')).toBeInTheDocument()
  })

  test('the customer is the label, a link opens the conversation of the viewer role', async () => {
    renderPanel('officer')
    await settled()
    expect(screen.getByRole('link', { name: 'Mở hội thoại' })).toHaveAttribute('href', '/officer/conversations/5f1c2a3e-0000-4000-8000-0000000000a1')
    expect(screen.getByText('Telegram')).toBeInTheDocument()
  })
})

describe('owner line', () => {
  test('no owner at all', async () => {
    list = { items: [ticket({ ownerUserId: null, ownerName: null })], nextCursor: null }
    renderPanel('manager')
    await settled()
    expect(screen.getByText('Chưa có người phụ trách')).toBeInTheDocument()
  })

  test('a name is shown', async () => {
    renderPanel('manager')
    await settled()
    expect(screen.getByText('Phụ trách: An')).toBeInTheDocument()
  })

  test('a null name on a ticket that has an owner: an officer sees "Có người phụ trách", a manager "Chưa tra được tên"', async () => {
    list = { items: [ticket({ ownerUserId: 'u-other', ownerName: null })], nextCursor: null }
    const first = renderPanel('officer', OWNER_ID)
    await settled()
    expect(screen.getByText('Có người phụ trách')).toBeInTheDocument()
    first.unmount()
    renderPanel('manager')
    await settled()
    expect(screen.getByText('Chưa tra được tên')).toBeInTheDocument()
  })
})

describe('which actions are offered', () => {
  test('a manager gets pause on an open ticket, resume on a paused one, reopen on one closed as resolved', async () => {
    list = {
      items: [
        ticket({ id: 'open-1', customerLabel: 'Khách #1' }),
        ticket({ id: 'paused-1', customerLabel: 'Khách #2', pausedAt: '2026-12-03T17:00:00.000Z' }),
        ticket({ id: 'closed-1', customerLabel: 'Khách #3', status: 'closed', closeKind: 'resolved', closedAt: '2026-12-03T17:30:00.000Z', ownerUserId: 'u-other' }),
      ],
      nextCursor: null,
    }
    renderPanel('manager')
    await screen.findByText('Khách #1')
    expect(screen.getAllByRole('button', { name: 'Tạm dừng' })).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: 'Tiếp tục' })).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: 'Mở lại' })).toHaveLength(1)
  })

  test('an officer gets no action on a ticket another officer owns', async () => {
    list = { items: [ticket({ ownerUserId: 'u-other', ownerName: null })], nextCursor: null }
    renderPanel('officer', OWNER_ID)
    await settled()
    expect(screen.queryByRole('button', { name: 'Tạm dừng' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Tiếp tục' })).not.toBeInTheDocument()
  })

  test('an officer gets pause on their own ticket', async () => {
    renderPanel('officer', OWNER_ID)
    await settled()
    expect(screen.getByRole('button', { name: 'Tạm dừng' })).toBeInTheDocument()
  })

  test('a released ticket gets no reopen', async () => {
    list = { items: [ticket({ status: 'closed', closeKind: 'released' })], nextCursor: null }
    renderPanel('manager')
    await settled()
    expect(screen.queryByRole('button', { name: 'Mở lại' })).not.toBeInTheDocument()
  })
})

describe('pause dialog', () => {
  test('confirm stays disabled until a reason is chosen, then sends exactly { reason_code }', async () => {
    fetchMock.mockResolvedValueOnce(respond(200))
    renderPanel('manager')
    await settled()
    fireEvent.click(screen.getByRole('button', { name: 'Tạm dừng' }))
    const dialog = screen.getByRole('dialog')
    const confirm = within(dialog).getByRole('button', { name: 'Tạm dừng' })
    expect(confirm).toBeDisabled()
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Đang chờ khách trả lời' }))
    expect(confirm).toBeEnabled()
    fireEvent.click(confirm)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/care/tickets/ticket-1/pause')
    expect(JSON.parse(init.body)).toEqual({ reason_code: 'waiting_customer' })
  })

  test('a double submit sends one request', async () => {
    let answer: (value: unknown) => void = () => undefined
    fetchMock.mockReturnValueOnce(new Promise((resolve) => { answer = resolve }))
    renderPanel('manager')
    await settled()
    fireEvent.click(screen.getByRole('button', { name: 'Tạm dừng' }))
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Lý do khác' }))
    const confirm = within(dialog).getByRole('button', { name: 'Tạm dừng' })
    fireEvent.click(confirm)
    fireEvent.click(confirm)
    fireEvent.submit(dialog.querySelector('form') as HTMLFormElement)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    answer(respond(200))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  test('after a 200 the dialog closes, the list and the summary are read again, and the status line says what happened', async () => {
    fetchMock.mockResolvedValueOnce(respond(200))
    renderPanel('manager')
    await settled()
    const before = listUrls().length
    const summaryBefore = fetchJsonMock.mock.calls.filter((call) => String(call[0]).includes('/summary')).length
    fireEvent.click(screen.getByRole('button', { name: 'Tạm dừng' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('radio', { name: 'Đang chờ nội bộ HTX' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Tạm dừng' }))
    expect(await screen.findByText('Đã tạm dừng phiếu.')).toBeInTheDocument()
    await waitFor(() => expect(listUrls().length).toBeGreaterThan(before))
    expect(fetchJsonMock.mock.calls.filter((call) => String(call[0]).includes('/summary')).length).toBeGreaterThan(summaryBefore)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('focus returns to the ticket row after a 200 when the row is still in the list', async () => {
    fetchMock.mockResolvedValueOnce(respond(200))
    renderPanel('manager')
    await settled()
    fireEvent.click(screen.getByRole('button', { name: 'Tạm dừng' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('radio', { name: 'Lý do khác' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Tạm dừng' }))
    await screen.findByText('Đã tạm dừng phiếu.')
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector('[data-ticket-id="ticket-1"]')))
  })
})

describe('resume and reopen', () => {
  test('resume is a confirm with no body', async () => {
    list = { items: [ticket({ pausedAt: '2026-12-03T17:00:00.000Z' })], nextCursor: null }
    fetchMock.mockResolvedValueOnce(respond(200))
    renderPanel('manager')
    await settled()
    fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByRole('radio')).not.toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tiếp tục' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/care/tickets/ticket-1/resume')
    expect(init.body).toBeUndefined()
    expect(await screen.findByText('Đã tiếp tục phiếu.')).toBeInTheDocument()
  })

  test('reopen sends exactly { reason_code } and its confirm waits for a reason', async () => {
    list = { items: [ticket({ status: 'closed', closeKind: 'resolved', closedAt: '2026-12-03T17:30:00.000Z' })], nextCursor: null }
    fetchMock.mockResolvedValueOnce(respond(200))
    renderPanel('manager')
    await settled()
    fireEvent.click(screen.getByRole('button', { name: 'Mở lại' }))
    const dialog = screen.getByRole('dialog')
    const confirm = within(dialog).getByRole('button', { name: 'Mở lại' })
    expect(confirm).toBeDisabled()
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Khách quay lại hỏi tiếp' }))
    fireEvent.click(confirm)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(fetchMock.mock.calls[0][0]).toBe('/api/care/tickets/ticket-1/reopen')
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ reason_code: 'customer_returned' })
  })

  test.each([
    ['REASON_CODE_REQUIRED', 'Cần chọn một lý do trong danh sách.'],
    ['TICKET_TRANSITION', 'Phiếu không còn ở trạng thái này. Danh sách đã được tải lại.'],
    ['TICKET_ALREADY_OPEN', 'Hội thoại này đang có một phiếu khác còn mở.'],
    ['care_session_not_yours', 'Phiên đang do cán bộ khác phụ trách.'],
    ['SOMETHING_NEW', 'Không thực hiện được. Vui lòng thử lại.'],
  ])('a refusal %s keeps the dialog open with its sentence and reads the list again', async (code, sentence) => {
    fetchMock.mockResolvedValueOnce(refusal(code))
    renderPanel('manager')
    await settled()
    const before = listUrls().length
    fireEvent.click(screen.getByRole('button', { name: 'Tạm dừng' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('radio', { name: 'Lý do khác' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Tạm dừng' }))
    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent(sentence)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await waitFor(() => expect(listUrls().length).toBeGreaterThan(before))
  })
})

describe('states', () => {
  test('loading is a line, and a failed list shows the error with retry', async () => {
    fetchJsonMock.mockImplementation((url: string) => (url.includes('/summary') ? Promise.resolve({ data: SUMMARY }) : new Promise(() => undefined)))
    const first = renderPanel()
    expect(await screen.findByText('Đang tải phiếu...')).toBeInTheDocument()
    first.unmount()

    fetchJsonMock.mockImplementation((url: string) => (url.includes('/summary') ? Promise.resolve({ data: SUMMARY }) : Promise.reject(new Error('x'))))
    renderPanel()
    expect(await screen.findByText(LOAD_FAILED)).toBeInTheDocument()
    fetchJsonMock.mockImplementation((url: string) => (url.includes('/summary') ? Promise.resolve({ data: SUMMARY }) : Promise.resolve({ data: list })))
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    expect(await screen.findByText('Khách #a1')).toBeInTheDocument()
  })
})

describe('the rendered text', () => {
  /** No digit run that could be a phone number or a channel id, and no session or owner id, in what is on screen now. */
  function expectNoCustomerIdentifiers(where: string) {
    const text = document.body.textContent ?? ''
    expect({ where, digits: /\d{8,}/.test(text) }).toEqual({ where, digits: false })
    expect({ where, session: text.includes('5f1c2a3e') }).toEqual({ where, session: false })
    expect({ where, owner: text.includes(OWNER_ID) }).toEqual({ where, owner: false })
    expect({ where, phone: text.includes(NOT_IN_CONTRACT.phone) || text.includes(NOT_IN_CONTRACT.channelUserId) }).toEqual({ where, phone: false })
  }

  test('no state the panel shows carries a phone number, a channel id, a session id or an owner id', async () => {
    const ticketWithOwner = ticket({ id: 'ticket-2', customerLabel: 'Khách #b2', ownerUserId: 'u-other', ownerName: null })
    // loading
    fetchJsonMock.mockImplementation((url: string) => (url.includes('/summary') ? new Promise(() => undefined) : new Promise(() => undefined)))
    const loading = renderPanel('manager')
    await screen.findByText('Đang tải phiếu...')
    expectNoCustomerIdentifiers('loading')
    loading.unmount()

    // list error and summary error
    fetchJsonMock.mockImplementation((url: string) => (url.includes('/summary') ? Promise.reject(new Error('x')) : Promise.reject(new Error('x'))))
    const failed = renderPanel('manager')
    await screen.findByText(LOAD_FAILED)
    await screen.findByText('Không tải được tổng hợp. Vui lòng thử lại.')
    expectNoCustomerIdentifiers('error')
    failed.unmount()

    // empty, both kinds
    list = { items: [], nextCursor: null }
    fetchJsonMock.mockImplementation((url: string) => (url.includes('/summary') ? Promise.resolve({ data: SUMMARY }) : Promise.resolve({ data: list })))
    const empty = renderPanel('manager')
    await screen.findByText('Chưa có phiếu nào với bộ lọc này.')
    expectNoCustomerIdentifiers('empty')
    empty.unmount()

    // the list for each role, and the owner line of the other person's ticket
    list = { items: [ticket(), ticketWithOwner], nextCursor: null }
    const asManager = renderPanel('manager')
    await screen.findByText('Khách #a1')
    expectNoCustomerIdentifiers('list manager')
    asManager.unmount()
    const asOfficer = renderPanel('officer', OWNER_ID)
    await screen.findByText('Khách #a1')
    expectNoCustomerIdentifiers('list officer')
    fireEvent.click(screen.getByRole('button', { name: 'Tạm dừng' }))
    expectNoCustomerIdentifiers('pause dialog open')
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('radio', { name: 'Lý do khác' }))
    fetchMock.mockResolvedValueOnce(respond(409, { error: { code: 'TICKET_TRANSITION', message: 'x' } }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Tạm dừng' }))
    await within(screen.getByRole('dialog')).findByRole('alert')
    expectNoCustomerIdentifiers('refusal shown')
    asOfficer.unmount()

    // the empty page that has a cursor: its answer carries no ticket, so there is nothing to leak beyond the line itself
    list = { items: [], nextCursor: '500' }
    const emptyWithCursor = renderPanel('manager')
    await screen.findByText('Chưa thấy phiếu phù hợp trong phần đã quét.')
    expectNoCustomerIdentifiers('empty page with cursor')
    emptyWithCursor.unmount()

    // the resume dialog and the reopen dialog, each for a ticket whose fixture carries the values
    list = { items: [ticket({ pausedAt: '2026-12-03T17:00:00.000Z' })], nextCursor: null }
    const resume = renderPanel('manager')
    await screen.findByText('Khách #a1')
    fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục' }))
    expectNoCustomerIdentifiers('resume dialog open')
    resume.unmount()

    list = { items: [ticket({ status: 'closed', closeKind: 'resolved', closedAt: '2026-12-03T17:30:00.000Z' })], nextCursor: null }
    const reopen = renderPanel('manager')
    await screen.findByText('Khách #a1')
    fireEvent.click(screen.getByRole('button', { name: 'Mở lại' }))
    expectNoCustomerIdentifiers('reopen dialog open')
    reopen.unmount()

    // the success line after a 200
    list = { items: [ticket()], nextCursor: null }
    fetchMock.mockResolvedValueOnce(respond(200))
    const success = renderPanel('manager')
    await screen.findByText('Khách #a1')
    fireEvent.click(screen.getByRole('button', { name: 'Tạm dừng' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('radio', { name: 'Lý do khác' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Tạm dừng' }))
    await screen.findByText('Đã tạm dừng phiếu.')
    expectNoCustomerIdentifiers('success status line')
    success.unmount()
  })
})

describe('browser storage', () => {
  test('no source file of the feature reads or writes browser storage', () => {
    const dir = join(__dirname, '..', '..', '..', 'components', 'features', 'care-queue')
    const sources = readdirSync(dir).filter((name) => /\.(tsx?|css)$/.test(name))
    expect(sources.length).toBeGreaterThan(0)
    for (const name of sources) {
      const source = readFileSync(join(dir, name), 'utf8')
      expect({ name, hit: /localStorage|sessionStorage|indexedDB|document\.cookie/.test(source) }).toEqual({ name, hit: false })
    }
  })
})
