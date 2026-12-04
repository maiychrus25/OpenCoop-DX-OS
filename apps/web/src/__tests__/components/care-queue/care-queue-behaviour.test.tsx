// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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

const OWNER_ID = 'u-owner'
const LOAD_FAILED = 'Không thể tải dữ liệu. Vui lòng thử lại sau.'
const clock = { state: 'on_track' as const, elapsedMinutes: 30, targetMinutes: 240 }
const SUMMARY: TicketSummary = {
  open: 2,
  byTopic: { complaint: 2, health: 0, needs_human: 0, timeout: 0, guard_refused: 0, send_failed: 0, staff_takeover: 0, none: 0 },
  sla: { response: { warning: 0, breached: 0 }, resolution: { warning: 0, breached: 0 } },
  scanned: 2,
  partial: false,
  dataStatus: 'real',
}

function ticket(overrides: Partial<CareTicket> = {}): CareTicket {
  return {
    id: 'ticket-1',
    sessionId: '5f1c2a3e-0000-4000-8000-0000000000a1',
    status: 'open',
    ownerUserId: OWNER_ID,
    ownerName: 'An',
    openedAt: '2026-12-03T02:00:00.000Z',
    closedAt: null,
    closeKind: null,
    pausedAt: null,
    topic: 'complaint',
    channel: 'telegram',
    customerLabel: 'Khách #a1',
    sla: { response: clock, resolution: { ...clock, state: 'warning' } },
    csat: { askedAt: null, score: null },
    dataStatus: 'real',
    ...overrides,
  }
}

/** Routes every read by its URL: the summary, then the list by its query. A handler may return a promise that the test settles. */
function route(list: (url: string) => Promise<unknown>) {
  fetchJsonMock.mockImplementation((url: string) => (url.includes('/summary') ? Promise.resolve({ data: SUMMARY }) : list(url)))
}
const page = (items: CareTicket[], nextCursor: string | null) => Promise.resolve({ data: { items, nextCursor } })
const respond = (status: number, body: unknown = { data: { ok: true } }) => ({ ok: status < 400, status, json: async () => body })
const card = (id: string) => document.querySelector<HTMLElement>(`[data-ticket-id="${id}"]`) as HTMLElement
const listUrls = () => fetchJsonMock.mock.calls.map((call) => call[0] as string).filter((url) => url.startsWith('/api/care/tickets?'))

beforeEach(() => {
  jest.clearAllMocks()
})

describe('a clock nobody answered', () => {
  test('a not_applicable clock shows its name and Không áp dụng, with no minutes; the other clock keeps its line', async () => {
    route(() => page([ticket({ status: 'closed', closeKind: 'released', closedAt: '2026-12-03T03:00:00.000Z', ownerUserId: null, ownerName: null, sla: { response: { ...clock, state: 'not_applicable' }, resolution: { ...clock, state: 'not_applicable' } } })], null))
    render(<CareQueuePanel role="manager" viewerId={OWNER_ID} />)
    await screen.findByText('Khách #a1')
    const within1 = within(card('ticket-1'))
    expect(within1.getAllByText('Không áp dụng', { selector: 'span' })).toHaveLength(2)
    expect(within1.getByText('Hạn phản hồi')).toBeInTheDocument()
    expect(within1.queryByText(/đã dùng/)).not.toBeInTheDocument()
  })

  test('the other clock keeps its minutes when only one clock is not applicable', async () => {
    route(() => page([ticket({ sla: { response: { state: 'not_applicable', elapsedMinutes: 0, targetMinutes: 240 }, resolution: { ...clock, state: 'on_track' } } })], null))
    render(<CareQueuePanel role="manager" viewerId={OWNER_ID} />)
    await screen.findByText('Khách #a1')
    const inside = within(card('ticket-1'))
    expect(inside.getAllByText(/đã dùng/)).toHaveLength(1)
    expect(inside.getByText('đã dùng 30 / 240 phút làm việc')).toBeInTheDocument()
  })
})

describe('the status line', () => {
  test('a filter change clears the old sentence', async () => {
    route(() => page([ticket()], null))
    render(<CareQueuePanel role="manager" viewerId={OWNER_ID} />)
    await screen.findByText('Khách #a1')
    fetchMock.mockResolvedValueOnce(respond(200))
    fireEvent.click(screen.getByRole('button', { name: 'Tạm dừng' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('radio', { name: 'Lý do khác' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Tạm dừng' }))
    expect(await screen.findByText('Đã tạm dừng phiếu.')).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('Chỉ phiếu của tôi'))
    await waitFor(() => expect(screen.queryByText('Đã tạm dừng phiếu.')).not.toBeInTheDocument())
  })

  test('opening a dialog clears the sentence, so the same action is announced again', async () => {
    route(() => page([ticket()], null))
    render(<CareQueuePanel role="manager" viewerId={OWNER_ID} />)
    await screen.findByText('Khách #a1')
    fetchMock.mockResolvedValue(respond(200))
    const pauseOnce = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Tạm dừng' }))
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('radio', { name: 'Lý do khác' }))
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Tạm dừng' }))
    }
    await pauseOnce()
    expect(await screen.findByText('Đã tạm dừng phiếu.')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Tạm dừng' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Tạm dừng' }))
    await waitFor(() => expect(screen.queryByText('Đã tạm dừng phiếu.')).not.toBeInTheDocument())
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('radio', { name: 'Lý do khác' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Tạm dừng' }))
    expect(await screen.findByText('Đã tạm dừng phiếu.')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})

describe('a refresh keeps the list on screen', () => {
  test('after a refusal the row stays, and Hủy hands focus back to the button that opened the dialog', async () => {
    let refreshed = false
    route(() => {
      if (refreshed) return new Promise(() => undefined)
      return page([ticket()], null)
    })
    render(<CareQueuePanel role="manager" viewerId={OWNER_ID} />)
    await screen.findByText('Khách #a1')
    const opener = screen.getByRole('button', { name: 'Tạm dừng' })
    refreshed = true
    fetchMock.mockResolvedValueOnce(respond(409, { error: { code: 'TICKET_TRANSITION', message: 'x' } }))
    opener.focus()
    fireEvent.click(opener)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('radio', { name: 'Lý do khác' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Tạm dừng' }))
    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent('Phiếu không còn ở trạng thái này.')
    // The list refresh is still in flight: the row is there, and no loading line replaces the list behind the dialog.
    expect(card('ticket-1')).toBeInTheDocument()
    expect(screen.queryByText('Đang tải phiếu...')).not.toBeInTheDocument()

    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Hủy' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(document.activeElement).toBe(opener)
    expect(document.activeElement).not.toBe(document.body)
  })

  test('Escape on a dialog with no request leaves focus on the button that opened it', async () => {
    route(() => page([ticket()], null))
    render(<CareQueuePanel role="manager" viewerId={OWNER_ID} />)
    await screen.findByText('Khách #a1')
    const opener = screen.getByRole('button', { name: 'Tạm dừng' })
    opener.focus()
    fireEvent.click(opener)
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(document.activeElement).toBe(opener)
  })

  test('when the opener is gone (a re-read during the dialog paused the ticket), focus goes to the row, never the body', async () => {
    let refreshed = false
    route(() => page([ticket({ pausedAt: refreshed ? '2026-12-03T17:00:00.000Z' : null })], null))
    render(<CareQueuePanel role="manager" viewerId={OWNER_ID} />)
    await screen.findByText('Khách #a1')
    const opener = screen.getByRole('button', { name: 'Tạm dừng' })
    refreshed = true
    fetchMock.mockResolvedValueOnce(respond(409, { error: { code: 'TICKET_TRANSITION', message: 'x' } }))
    opener.focus()
    fireEvent.click(opener)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('radio', { name: 'Lý do khác' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Tạm dừng' }))
    await within(screen.getByRole('dialog')).findByRole('alert')
    await screen.findByRole('button', { name: 'Tiếp tục' })
    expect(opener.isConnected).toBe(false)

    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Hủy' }))
    await waitFor(() => expect(document.activeElement).toBe(card('ticket-1')))
    expect(document.activeElement).not.toBe(document.body)
  })

  test('when the opener is gone and the row is gone too, focus goes to the list heading, never the body', async () => {
    let refreshed = false
    route(() => page(refreshed ? [] : [ticket()], null))
    render(<CareQueuePanel role="manager" viewerId={OWNER_ID} />)
    await screen.findByText('Khách #a1')
    const opener = screen.getByRole('button', { name: 'Tạm dừng' })
    refreshed = true
    fetchMock.mockResolvedValueOnce(respond(409, { error: { code: 'TICKET_TRANSITION', message: 'x' } }))
    opener.focus()
    fireEvent.click(opener)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('radio', { name: 'Lý do khác' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Tạm dừng' }))
    await within(screen.getByRole('dialog')).findByRole('alert')
    await screen.findByText('Chưa có phiếu nào với bộ lọc này.')
    expect(opener.isConnected).toBe(false)

    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Hủy' }))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Phiếu chăm sóc', level: 2 })))
  })

  test('a failed re-read after a 200 does not move focus when a later read succeeds (Thử lại)', async () => {
    let fail = false
    route(() => (fail ? Promise.reject(new Error('x')) : page([ticket()], null)))
    fetchMock.mockResolvedValueOnce(respond(200))
    render(<CareQueuePanel role="manager" viewerId={OWNER_ID} />)
    await screen.findByText('Khách #a1')
    fail = true
    fireEvent.click(screen.getByRole('button', { name: 'Tạm dừng' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('radio', { name: 'Lý do khác' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Tạm dừng' }))
    expect(await screen.findByText(LOAD_FAILED)).toBeInTheDocument()
    fail = false
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    await screen.findByText('Khách #a1')
    await new Promise((resolve) => setTimeout(resolve, 10))
    // Before the fix this read moved focus to the row (the 200's target survived the failed read).
    expect(document.activeElement).not.toBe(card('ticket-1'))
    expect(document.activeElement).not.toBe(screen.getByRole('heading', { name: 'Phiếu chăm sóc', level: 2 }))
  })

  test('after a 200 every page on screen is read again, and focus goes to a ticket from page two that is still listed', async () => {
    route((url) => (url.includes('cursor=50') ? page([ticket({ id: 'ticket-2', customerLabel: 'Khách #b2' })], null) : page([ticket()], '50')))
    render(<CareQueuePanel role="manager" viewerId={OWNER_ID} />)
    await screen.findByText('Khách #a1')
    fireEvent.click(screen.getByRole('button', { name: 'Xem thêm' }))
    await screen.findByText('Khách #b2')

    fetchMock.mockResolvedValueOnce(respond(200))
    fireEvent.click(within(card('ticket-2')).getByRole('button', { name: 'Tạm dừng' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('radio', { name: 'Lý do khác' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Tạm dừng' }))
    await screen.findByText('Đã tạm dừng phiếu.')
    await waitFor(() => expect(listUrls().filter((url) => url === '/api/care/tickets?status=open&cursor=50')).toHaveLength(2))
    expect(screen.getByText('Khách #a1')).toBeInTheDocument()
    expect(screen.getByText('Khách #b2')).toBeInTheDocument()
    await waitFor(() => expect(document.activeElement).toBe(card('ticket-2')))
  })

  test('when the ticket is gone after the refresh, focus goes to the list heading', async () => {
    let answered = false
    route(() => page(answered ? [] : [ticket()], null))
    render(<CareQueuePanel role="manager" viewerId={OWNER_ID} />)
    await screen.findByText('Khách #a1')
    answered = true
    fetchMock.mockResolvedValueOnce(respond(200))
    fireEvent.click(screen.getByRole('button', { name: 'Tạm dừng' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('radio', { name: 'Lý do khác' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Tạm dừng' }))
    await screen.findByText('Chưa có phiếu nào với bộ lọc này.')
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Phiếu chăm sóc', level: 2 })))
  })
})

describe('an old Xem thêm page is dropped', () => {
  test('a page in flight, then a filter change, then the old page arrives: it is dropped', async () => {
    let resolveOld: (value: unknown) => void = () => undefined
    route((url) => {
      if (url.includes('cursor=50')) return new Promise((resolve) => { resolveOld = resolve })
      if (url.includes('status=closed')) return page([ticket({ id: 'closed-1', customerLabel: 'Khách #c3', status: 'closed', closeKind: 'resolved', closedAt: '2026-12-03T03:00:00.000Z' })], null)
      return page([ticket()], '50')
    })
    render(<CareQueuePanel role="manager" viewerId={OWNER_ID} />)
    await screen.findByText('Khách #a1')
    fireEvent.click(screen.getByRole('button', { name: 'Xem thêm' }))
    fireEvent.change(screen.getByLabelText(/^Trạng thái/), { target: { value: 'closed' } })
    await screen.findByText('Khách #c3')
    resolveOld({ data: { items: [ticket({ id: 'ticket-old', customerLabel: 'Khách #old' })], nextCursor: null } })
    await act(async () => undefined)
    expect(screen.queryByText('Khách #old')).not.toBeInTheDocument()
    expect(screen.getByText('Khách #c3')).toBeInTheDocument()
  })

  test('a page in flight, then an action succeeds: the old page is dropped', async () => {
    let resolveOld: (value: unknown) => void = () => undefined
    route((url) => {
      if (url.includes('cursor=50')) return new Promise((resolve) => { resolveOld = resolve })
      return page([ticket()], '50')
    })
    fetchMock.mockResolvedValueOnce(respond(200))
    render(<CareQueuePanel role="manager" viewerId={OWNER_ID} />)
    await screen.findByText('Khách #a1')
    fireEvent.click(screen.getByRole('button', { name: 'Xem thêm' }))
    fireEvent.click(screen.getByRole('button', { name: 'Tạm dừng' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('radio', { name: 'Lý do khác' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Tạm dừng' }))
    await screen.findByText('Đã tạm dừng phiếu.')
    resolveOld({ data: { items: [ticket({ id: 'ticket-old', customerLabel: 'Khách #old' })], nextCursor: null } })
    await act(async () => undefined)
    expect(screen.queryByText('Khách #old')).not.toBeInTheDocument()
  })
})

describe('the dialog submit guard', () => {
  test('two submit events in the same tick send one request', async () => {
    route(() => page([ticket()], null))
    render(<CareQueuePanel role="manager" viewerId={OWNER_ID} />)
    await screen.findByText('Khách #a1')
    fetchMock.mockReturnValue(new Promise(() => undefined))
    fireEvent.click(screen.getByRole('button', { name: 'Tạm dừng' }))
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Lý do khác' }))
    const form = dialog.querySelector('form') as HTMLFormElement
    // Both events land before React renders the disabled button: only the in-flight ref can stop the second.
    act(() => {
      fireEvent.submit(form)
      fireEvent.submit(form)
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
