// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import { HANDOVER_REASON_CODES } from '@/domain/agent/ports/StaffTaskRepository'
import { StaffTaskPanel } from '@/components/features/staff-tasks/StaffTaskPanel'
import { HANDOVER_REASON_LABEL, SOURCE_LINK_LABEL } from '@/components/features/staff-tasks/task-format'

const fetchJsonMock = jest.fn()
jest.mock('@/lib/api/fetch-json', () => ({
  fetchJson: (...args: unknown[]) => fetchJsonMock(...args),
  LOAD_FAILED_MESSAGE: 'Không thể tải dữ liệu. Vui lòng thử lại sau.',
}))
const fetchMock = jest.fn()
global.fetch = fetchMock as never

const task = (o: Record<string, unknown> = {}) => ({
  id: 't1', title_vi: 'Gọi lại khách hỏi giá', note_vi: null, due_date: '2026-12-03', status: 'open', assignee_ref: 'user:u1',
  assignee_name: 'An', source_kind: 'care.handoff', source_session_id: null, conversation_href: null, created_at: '2026-12-02T00:00:00Z',
  outcome_vi: null, needs_acceptance: false, submitted_at: null, awaiting_acceptance: false, acceptance_degraded: null, no_acceptor: null,
  source_ref: null, ...o,
})
const respond = (status: number, body: unknown = {}) => ({ ok: status < 400, status, json: async () => body })
const apiError = (status: number, message: string) => respond(status, { error: { message } })
const sentBody = (call: unknown[]) => JSON.parse((call[1] as { body: string }).body)
const assignees = { assignees: [{ ref: 'user:u1', name: 'An', role: 'officer' }, { ref: 'user:u2', name: 'Bình', role: 'officer' }] }

beforeEach(() => {
  jest.clearAllMocks()
  fetchJsonMock.mockImplementation(async (url: string) => (url.startsWith('/api/staff-tasks/assignees') ? assignees : { tasks: [task()] }))
})

describe('switch off (DXOS_STAFF_TASK_HANDOVER off): the screen sends what it sent before', () => {
  test('Xong posts with no body and opens no dialog', async () => {
    fetchMock.mockResolvedValueOnce(respond(200, { task: task({ status: 'done' }) }))
    render(<StaffTaskPanel role="officer" viewerId="u1" />)
    await screen.findByText('Gọi lại khách hỏi giá')
    fireEvent.click(screen.getByRole('button', { name: 'Xong' }))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]).toEqual(['/api/staff-tasks/t1/done', { method: 'POST' }])
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('Giao lại has no reason group and posts only the assignee', async () => {
    fetchMock.mockResolvedValueOnce(respond(200, { task: task({ assignee_ref: 'user:u2' }) }))
    render(<StaffTaskPanel role="manager" viewerId="u1" />)
    await screen.findByText('Gọi lại khách hỏi giá')
    fireEvent.click(screen.getByRole('button', { name: 'Giao lại' }))
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('option', { name: 'Bình' })
    expect(within(dialog).queryByRole('radio')).not.toBeInTheDocument()
    fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'user:u2' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Giao lại' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(fetchMock.mock.calls[0][0]).toBe('/api/staff-tasks/t1/reassign')
    expect(sentBody(fetchMock.mock.calls[0])).toEqual({ assignee_ref: 'user:u2' })
  })

  test('no orphan section and no call to the orphan or bulk routes for a manager', async () => {
    render(<StaffTaskPanel role="manager" viewerId="u1" />)
    await screen.findByText('Gọi lại khách hỏi giá')
    expect(screen.queryByText('Việc chưa có người phụ trách')).not.toBeInTheDocument()
    expect(fetchJsonMock.mock.calls.map((c) => c[0])).not.toContain('/api/staff-tasks/orphans')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test('a row without source_ref and without conversation_href shows no link at all', async () => {
    render(<StaffTaskPanel role="officer" viewerId="u1" />)
    await screen.findByText('Gọi lại khách hỏi giá')
    expect(screen.queryAllByRole('link')).toHaveLength(0)
  })
})

describe('switch on: the result and the reason are asked', () => {
  test('Xong asks for the result; a blank result is not sent; the trimmed result is', async () => {
    render(<StaffTaskPanel role="officer" viewerId="u1" handoverEnabled />)
    await screen.findByText('Gọi lại khách hỏi giá')
    fireEvent.click(screen.getByRole('button', { name: 'Xong' }))
    const dialog = await screen.findByRole('dialog')
    const submit = within(dialog).getByRole('button', { name: 'Xong việc' })
    expect(submit).toBeDisabled()
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: '   ' } })
    expect(submit).toBeDisabled()
    expect(fetchMock).not.toHaveBeenCalled()

    const typed = '  Đã gọi, khách hẹn thứ bảy  '
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: typed } })
    expect(within(dialog).getByText(`${typed.length}/300 ký tự`)).toBeInTheDocument()
    expect(within(dialog).getByRole('textbox')).toHaveAccessibleDescription(`${typed.length}/300 ký tự`)
    fetchMock.mockResolvedValueOnce(respond(200, { task: task({ status: 'done' }) }))
    fireEvent.click(submit)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(fetchMock.mock.calls[0][0]).toBe('/api/staff-tasks/t1/done')
    expect(sentBody(fetchMock.mock.calls[0])).toEqual({ outcome_vi: 'Đã gọi, khách hẹn thứ bảy' })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  test('a refused result (400) stays in the dialog with the server sentence and the typed text', async () => {
    render(<StaffTaskPanel role="officer" viewerId="u1" handoverEnabled />)
    await screen.findByText('Gọi lại khách hỏi giá')
    fireEvent.click(screen.getByRole('button', { name: 'Xong' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Kết quả' } })
    fetchMock.mockResolvedValueOnce(apiError(400, 'Cần ghi kết quả (1 đến 300 ký tự) khi xong việc.'))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xong việc' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Cần ghi kết quả (1 đến 300 ký tự) khi xong việc.')
    expect(within(dialog).getByRole('textbox')).toHaveValue('Kết quả')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  test('a task that needs acceptance still offers Nộp kết quả, not Xong', async () => {
    fetchJsonMock.mockResolvedValue({ tasks: [task({ needs_acceptance: true, status: 'in_progress' })] })
    render(<StaffTaskPanel role="accountant" viewerId="u1" handoverEnabled />)
    await screen.findByText('Gọi lại khách hỏi giá')
    expect(screen.getByRole('button', { name: 'Nộp kết quả' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Xong' })).not.toBeInTheDocument()
  })

  test('the reason cannot be skipped: no person or no reason keeps Giao lại disabled; the body carries the chosen code', async () => {
    fetchMock.mockResolvedValueOnce(respond(200, { task: task({ assignee_ref: 'user:u2' }) }))
    render(<StaffTaskPanel role="manager" viewerId="u1" handoverEnabled />)
    await screen.findByText('Gọi lại khách hỏi giá')
    fireEvent.click(screen.getByRole('button', { name: 'Giao lại' }))
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('option', { name: 'Bình' })
    const confirm = within(dialog).getByRole('button', { name: 'Giao lại' })
    expect(confirm).toBeDisabled()
    fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'user:u2' } })
    expect(confirm).toBeDisabled()
    for (const radio of within(dialog).getAllByRole('radio')) expect(radio).toBeRequired()
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Vắng mặt, không làm được' }))
    expect(confirm).toBeEnabled()
    fireEvent.click(confirm)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(sentBody(fetchMock.mock.calls[0])).toEqual({ assignee_ref: 'user:u2', reason_code: 'absence' })
  })

  test('each of the five codes has its label and the same order as the domain', () => {
    expect(Object.keys(HANDOVER_REASON_LABEL)).toEqual([...HANDOVER_REASON_CODES])
    expect(HANDOVER_REASON_CODES).toHaveLength(5)
    for (const code of HANDOVER_REASON_CODES) expect(HANDOVER_REASON_LABEL[code]).toMatch(/\S/)
  })

  test('the reason group lists the five labels as radio buttons', async () => {
    fetchMock.mockResolvedValueOnce(respond(200, { task: task() }))
    render(<StaffTaskPanel role="manager" viewerId="u1" handoverEnabled />)
    await screen.findByText('Gọi lại khách hỏi giá')
    fireEvent.click(screen.getByRole('button', { name: 'Giao lại' }))
    const dialog = await screen.findByRole('dialog')
    const radios = within(dialog).getAllByRole('radio')
    expect(radios.map((r) => (r.nextElementSibling as HTMLElement).textContent)).toEqual(HANDOVER_REASON_CODES.map((c) => HANDOVER_REASON_LABEL[c]))
  })
})

describe('source link', () => {
  test.each([
    ['settlement', { kind: 'settlement', href: '/manager/settlements/p1' }, 'Mở quyết toán', '/manager/settlements/p1'],
    ['leaf ticket', { kind: 'leaf_ticket', href: '/manager/leaf-tickets' }, 'Mở phiếu cân', '/manager/leaf-tickets'],
    ['proposal', { kind: 'proposal', href: '/officer/ai?proposal=p9' }, 'Mở đề xuất AI', '/officer/ai?proposal=p9'],
  ])('a %s source shows one link named for its kind', async (_kind, sourceRef, name, href) => {
    fetchJsonMock.mockResolvedValue({ tasks: [task({ source_ref: sourceRef })] })
    render(<StaffTaskPanel role="manager" viewerId="u1" />)
    await screen.findByText('Gọi lại khách hỏi giá')
    const links = screen.getAllByRole('link')
    expect(links).toHaveLength(1)
    expect(links[0]).toHaveTextContent(name)
    expect(links[0]).toHaveAttribute('href', href)
    expect(SOURCE_LINK_LABEL[sourceRef.kind as keyof typeof SOURCE_LINK_LABEL]).toBe(name)
  })

  test('a conversation source pointing where conversation_href points shows one link, not two', async () => {
    fetchJsonMock.mockResolvedValue({ tasks: [task({ source_ref: { kind: 'conversation', href: '/officer/conversations/s1' }, conversation_href: '/officer/conversations/s1' })] })
    render(<StaffTaskPanel role="officer" viewerId="u1" />)
    await screen.findByText('Gọi lại khách hỏi giá')
    const links = screen.getAllByRole('link')
    expect(links).toHaveLength(1)
    expect(links[0]).toHaveTextContent('Mở hội thoại')
    expect(links[0]).toHaveAttribute('href', '/officer/conversations/s1')
  })

  test('a conversation source never adds the conversation_href link, even when the hrefs differ', async () => {
    fetchJsonMock.mockResolvedValue({ tasks: [task({ source_ref: { kind: 'conversation', href: '/officer/conversations/s1' }, conversation_href: '/officer/conversations/s9' })] })
    render(<StaffTaskPanel role="officer" viewerId="u1" />)
    await screen.findByText('Gọi lại khách hỏi giá')
    const links = screen.getAllByRole('link')
    expect(links).toHaveLength(1)
    expect(links[0]).toHaveAttribute('href', '/officer/conversations/s1')
  })

  test('an unknown source kind gets the fallback name, so no link is unnamed', async () => {
    fetchJsonMock.mockResolvedValue({ tasks: [task({ source_ref: { kind: 'something_new', href: '/officer/x' } })] })
    render(<StaffTaskPanel role="officer" viewerId="u1" />)
    await screen.findByText('Gọi lại khách hỏi giá')
    expect(screen.getByRole('link', { name: 'Mở nguồn' })).toHaveAttribute('href', '/officer/x')
  })

  test('a settlement source and a different conversation show both links', async () => {
    fetchJsonMock.mockResolvedValue({ tasks: [task({ source_ref: { kind: 'settlement', href: '/manager/settlements/p1' }, conversation_href: '/manager/conversations/s1' })] })
    render(<StaffTaskPanel role="manager" viewerId="u1" />)
    await screen.findByText('Gọi lại khách hỏi giá')
    expect(screen.getByRole('link', { name: 'Mở quyết toán' })).toHaveAttribute('href', '/manager/settlements/p1')
    expect(screen.getByRole('link', { name: 'Mở hội thoại' })).toHaveAttribute('href', '/manager/conversations/s1')
  })

  test('a null source_ref shows no source link and no "#"', async () => {
    fetchJsonMock.mockResolvedValue({ tasks: [task({ source_ref: null })] })
    render(<StaffTaskPanel role="officer" viewerId="u1" />)
    await screen.findByText('Gọi lại khách hỏi giá')
    expect(screen.queryAllByRole('link')).toHaveLength(0)
  })
})
