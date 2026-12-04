// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import { StaffTaskPanel } from '@/components/features/staff-tasks/StaffTaskPanel'

const fetchJsonMock = jest.fn()
jest.mock('@/lib/api/fetch-json', () => ({
  fetchJson: (...args: unknown[]) => fetchJsonMock(...args),
  LOAD_FAILED_MESSAGE: 'Không thể tải dữ liệu. Vui lòng thử lại sau.',
}))
const fetchMock = jest.fn()
global.fetch = fetchMock as never

const task = (o: Record<string, unknown> = {}) => ({
  id: 't1', title_vi: 'Đối chiếu phiếu cân tuần', note_vi: null, due_date: '2026-12-03', status: 'in_progress', assignee_ref: 'user:u1',
  assignee_name: 'An', source_kind: 'care.handoff', source_session_id: null, conversation_href: null, created_at: '2026-12-02T00:00:00Z',
  outcome_vi: null, needs_acceptance: false, submitted_at: null, awaiting_acceptance: false, acceptance_degraded: null, no_acceptor: null, ...o,
})
const respond = (status: number, body: unknown = {}) => ({ ok: status < 400, status, json: async () => body })
const apiError = (status: number, code: string, message: string) => respond(status, { error: { code, message } })

beforeEach(() => {
  jest.clearAllMocks()
  fetchJsonMock.mockResolvedValue({ tasks: [task({ needs_acceptance: true })] })
})

describe('assignee hands a task over for acceptance', () => {
  test('a task that needs acceptance offers Nộp kết quả, not Xong', async () => {
    render(<StaffTaskPanel role="accountant" viewerId="u1" />)
    await screen.findByText('Đối chiếu phiếu cân tuần')
    expect(screen.getByRole('button', { name: 'Nộp kết quả' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Xong' })).not.toBeInTheDocument()
  })

  test('the result text is required; the submit posts it and the row then waits for acceptance', async () => {
    render(<StaffTaskPanel role="accountant" viewerId="u1" />)
    await screen.findByText('Đối chiếu phiếu cân tuần')
    fireEvent.click(screen.getByRole('button', { name: 'Nộp kết quả' }))
    const dialog = await screen.findByRole('dialog')
    const submit = within(dialog).getByRole('button', { name: 'Nộp kết quả' })
    expect(submit).toBeDisabled()
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: '   ' } })
    expect(submit).toBeDisabled()
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Khớp 12 phiếu' } })
    fetchMock.mockResolvedValueOnce(respond(200, { task: task() }))
    fetchJsonMock.mockResolvedValue({ tasks: [task({ needs_acceptance: true, submitted_at: '2026-12-02T09:00:00Z', awaiting_acceptance: true, outcome_vi: 'Khớp 12 phiếu' })] })
    fireEvent.click(submit)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/staff-tasks/t1/submit', expect.objectContaining({ method: 'POST', body: JSON.stringify({ outcome_vi: 'Khớp 12 phiếu' }) })))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await screen.findByText('Đã nộp, đang chờ nghiệm thu')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Nộp kết quả' })).not.toBeInTheDocument()
    expect(screen.getByText('Kết quả nộp: Khớp 12 phiếu')).toBeInTheDocument()
  })

  test('a refused submit shows the server message inside the dialog and keeps the text', async () => {
    render(<StaffTaskPanel role="accountant" viewerId="u1" />)
    await screen.findByText('Đối chiếu phiếu cân tuần')
    fireEvent.click(screen.getByRole('button', { name: 'Nộp kết quả' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Kết quả' } })
    fetchMock.mockResolvedValueOnce(apiError(422, 'OUTCOME_REQUIRED', 'Cần ghi kết quả đối chiếu trước khi gửi nghiệm thu.'))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Nộp kết quả' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Cần ghi kết quả đối chiếu trước khi gửi nghiệm thu.')
    expect(within(dialog).getByRole('textbox')).toHaveValue('Kết quả')
  })

  test('a task still waiting is not offered Xong or Nộp kết quả again', async () => {
    fetchJsonMock.mockResolvedValue({ tasks: [task({ needs_acceptance: true, submitted_at: '2026-12-02T09:00:00Z', awaiting_acceptance: true, outcome_vi: 'Đã đối chiếu' })] })
    render(<StaffTaskPanel role="accountant" viewerId="u1" />)
    expect(await screen.findByText('Đã nộp, đang chờ nghiệm thu')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Xong|Nộp kết quả/ })).not.toBeInTheDocument()
  })

  test('a manager does not get Xong on a task that needs acceptance, even one of the cooperative', async () => {
    fetchJsonMock.mockResolvedValue({ tasks: [task({ needs_acceptance: true, assignee_ref: 'user:u2', assignee_name: 'Bình' })] })
    render(<StaffTaskPanel role="manager" viewerId="u1" />)
    await screen.findByText('Đối chiếu phiếu cân tuần')
    fireEvent.click(screen.getByRole('button', { name: 'Cả HTX' }))
    await screen.findByText('Giao cho Bình')
    expect(screen.queryByRole('button', { name: 'Xong' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Nộp kết quả' })).not.toBeInTheDocument()
  })

  test('a 409 after a submit reloads the list and says the task changed', async () => {
    render(<StaffTaskPanel role="accountant" viewerId="u1" />)
    await screen.findByText('Đối chiếu phiếu cân tuần')
    fireEvent.click(screen.getByRole('button', { name: 'Nộp kết quả' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Kết quả' } })
    fetchMock.mockResolvedValueOnce(apiError(409, 'STAFF_TASK_TRANSITION', 'Việc này đã được nộp hoặc đã xong.'))
    fetchJsonMock.mockResolvedValue({ tasks: [] })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Nộp kết quả' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await screen.findByRole('alert')).toHaveTextContent('Việc vừa được cập nhật')
  })
})

describe('acceptor view', () => {
  test('only a manager gets the third view Chờ tôi nghiệm thu, which lists scope=accept', async () => {
    const { unmount } = render(<StaffTaskPanel role="officer" viewerId="u1" />)
    await screen.findByText('Đối chiếu phiếu cân tuần')
    expect(screen.queryByRole('button', { name: 'Chờ tôi nghiệm thu' })).not.toBeInTheDocument()
    unmount()

    render(<StaffTaskPanel role="manager" viewerId="u9" />)
    await screen.findByText('Đối chiếu phiếu cân tuần')
    fireEvent.click(screen.getByRole('button', { name: 'Chờ tôi nghiệm thu' }))
    await waitFor(() => expect(fetchJsonMock).toHaveBeenLastCalledWith('/api/staff-tasks?scope=accept'))
    expect(screen.queryByRole('button', { name: 'Cả HTX' })).not.toBeInTheDocument()
  })

  test('an acceptor sees the submitted result, accepts, and sends back with a required reason', async () => {
    fetchJsonMock.mockResolvedValue({ tasks: [task({ id: 't2', status: 'in_progress', assignee_ref: 'user:u2', assignee_name: 'Bình', needs_acceptance: true, awaiting_acceptance: true, outcome_vi: 'Khớp 12 phiếu' })] })
    render(<StaffTaskPanel role="manager" viewerId="u9" />)
    await screen.findByText('Đối chiếu phiếu cân tuần')
    fireEvent.click(screen.getByRole('button', { name: 'Chờ tôi nghiệm thu' }))
    expect(await screen.findByText('Kết quả nộp: Khớp 12 phiếu')).toBeInTheDocument()

    fetchMock.mockResolvedValueOnce(respond(200, { task: task({ id: 't2', status: 'done' }) }))
    fireEvent.click(screen.getByRole('button', { name: 'Nghiệm thu' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/staff-tasks/t2/accept', { method: 'POST' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Trả lại' })).toBeEnabled())

    fireEvent.click(screen.getByRole('button', { name: 'Trả lại' }))
    const dialog = await screen.findByRole('dialog')
    const send = within(dialog).getByRole('button', { name: 'Trả lại việc' })
    expect(send).toBeDisabled()
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Thiếu ảnh đối chiếu' } })
    fetchMock.mockResolvedValueOnce(respond(200, { task: task({ id: 't2' }) }))
    fireEvent.click(send)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/staff-tasks/t2/reject', expect.objectContaining({ method: 'POST', body: JSON.stringify({ reason_vi: 'Thiếu ảnh đối chiếu' }) })))
  })

  test('a refused accept shows the server message on the row (NOT_ACCEPTOR)', async () => {
    fetchJsonMock.mockResolvedValue({ tasks: [task({ id: 't2', assignee_ref: 'user:u2', needs_acceptance: true, awaiting_acceptance: true, outcome_vi: 'Khớp' })] })
    render(<StaffTaskPanel role="manager" viewerId="u9" />)
    await screen.findByText('Đối chiếu phiếu cân tuần')
    fireEvent.click(screen.getByRole('button', { name: 'Chờ tôi nghiệm thu' }))
    fetchMock.mockResolvedValueOnce(apiError(403, 'NOT_ACCEPTOR', 'Bạn không phải người chịu trách nhiệm nghiệm thu bước này.'))
    fireEvent.click(await screen.findByRole('button', { name: 'Nghiệm thu' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Bạn không phải người chịu trách nhiệm nghiệm thu bước này.')
  })

  test('accept is sent once: the buttons are disabled while the request is in flight', async () => {
    fetchJsonMock.mockResolvedValue({ tasks: [task({ id: 't2', assignee_ref: 'user:u2', needs_acceptance: true, awaiting_acceptance: true, outcome_vi: 'Khớp' })] })
    let finish: (v: unknown) => void = () => undefined
    render(<StaffTaskPanel role="manager" viewerId="u9" />)
    await screen.findByText('Đối chiếu phiếu cân tuần')
    fireEvent.click(screen.getByRole('button', { name: 'Chờ tôi nghiệm thu' }))
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
    fetchJsonMock.mockResolvedValue({ tasks: [] })
    fireEvent.click(await screen.findByRole('button', { name: 'Nghiệm thu' }))
    expect(screen.getByRole('button', { name: 'Trả lại' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Nghiệm thu' }))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    finish(respond(200, { task: task({ status: 'done' }) }))
    expect(await screen.findByText('Chưa có việc nào chờ anh/chị nghiệm thu')).toBeInTheDocument()
  })

  test('the acceptor never sees accept or send-back on a task they submitted themselves', async () => {
    fetchJsonMock.mockResolvedValue({ tasks: [task({ id: 't3', assignee_ref: 'user:u9', assignee_name: 'Tôi', needs_acceptance: true, awaiting_acceptance: true, outcome_vi: 'Khớp' })] })
    render(<StaffTaskPanel role="manager" viewerId="u9" />)
    await screen.findByText('Đối chiếu phiếu cân tuần')
    fireEvent.click(screen.getByRole('button', { name: 'Chờ tôi nghiệm thu' }))
    await screen.findByText('Kết quả nộp: Khớp')
    expect(screen.queryByRole('button', { name: 'Nghiệm thu' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Trả lại' })).not.toBeInTheDocument()
  })
})

describe('manager list shows the acceptance state in words', () => {
  test('no acceptor is said in words, without blocking the list', async () => {
    fetchJsonMock.mockResolvedValue({ tasks: [
      task({ id: 'a', title_vi: 'Việc A', needs_acceptance: true, awaiting_acceptance: true, outcome_vi: 'x', no_acceptor: true, acceptance_degraded: null }),
      task({ id: 'b', title_vi: 'Việc B', assignee_name: 'Bình', assignee_ref: 'user:u2' }),
    ] })
    render(<StaffTaskPanel role="manager" viewerId="u1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Cả HTX' }))
    await screen.findByText('Việc A', { selector: 'h3' })
    expect(screen.getByText('Chưa ai có thể nghiệm thu việc này lúc này.')).toBeInTheDocument()
    expect(screen.getByText('Việc B', { selector: 'h3' })).toBeInTheDocument()
  })

  test('a fallback acceptor is said in words too', async () => {
    fetchJsonMock.mockResolvedValue({ tasks: [task({ id: 'a', title_vi: 'Việc A', needs_acceptance: true, awaiting_acceptance: true, outcome_vi: 'x', no_acceptor: false, acceptance_degraded: true })] })
    render(<StaffTaskPanel role="manager" viewerId="u1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Cả HTX' }))
    expect(await screen.findByText(/nghiệm thu tạm/)).toBeInTheDocument()
  })
})

describe('ReassignDialog uses the task id and says a submission is cleared', () => {
  test('the assignee list is asked for this task, and a submitted task warns before the change', async () => {
    fetchJsonMock.mockImplementation(async (url: string) =>
      url.startsWith('/api/staff-tasks/assignees') ? { assignees: [{ ref: 'user:u2', name: 'Bình', role: 'officer' }] } : { tasks: [task({ submitted_at: '2026-12-02T09:00:00Z', awaiting_acceptance: true, needs_acceptance: true, outcome_vi: 'Khớp' })] })
    render(<StaffTaskPanel role="manager" viewerId="u1" />)
    await screen.findByText('Đối chiếu phiếu cân tuần')
    fireEvent.click(screen.getByRole('button', { name: 'Giao lại' }))
    const dialog = await screen.findByRole('dialog')
    expect(fetchJsonMock).toHaveBeenCalledWith('/api/staff-tasks/assignees?task_id=t1')
    expect(within(dialog).getByText(/Giao lại sẽ xoá phần đã nộp kết quả/)).toBeInTheDocument()
    await within(dialog).findByRole('option', { name: 'Bình' })
  })

  test('after a reassign of a submitted task the list says the submission was cleared', async () => {
    fetchJsonMock.mockImplementation(async (url: string) =>
      url.startsWith('/api/staff-tasks/assignees') ? { assignees: [{ ref: 'user:u2', name: 'Bình', role: 'officer' }] } : { tasks: [task({ submitted_at: '2026-12-02T09:00:00Z', awaiting_acceptance: true, needs_acceptance: true, outcome_vi: 'Khớp' })] })
    fetchMock.mockResolvedValueOnce(respond(200, { task: task({ assignee_ref: 'user:u2', submitted_at: null }) }))
    render(<StaffTaskPanel role="manager" viewerId="u1" />)
    await screen.findByText('Đối chiếu phiếu cân tuần')
    fireEvent.click(screen.getByRole('button', { name: 'Giao lại' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(await within(dialog).findByRole('combobox'), { target: { value: 'user:u2' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Giao lại' }))
    expect(await screen.findByRole('status')).toHaveTextContent(/Việc đã nộp kết quả được xoá/)
  })
})

describe('round 1: accountant, acceptance flags, dialogs and refusals', () => {
  test('an accountant sees their own tasks only: no reassign, no scope switch, no acceptor view', async () => {
    fetchJsonMock.mockResolvedValue({ tasks: [task({ needs_acceptance: true })] })
    render(<StaffTaskPanel role="accountant" viewerId="u1" />)
    await screen.findByText('Đối chiếu phiếu cân tuần')
    expect(fetchJsonMock).toHaveBeenLastCalledWith('/api/staff-tasks?scope=mine&status=open,in_progress')
    expect(screen.queryByRole('button', { name: 'Giao lại' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cả HTX' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Chờ tôi nghiệm thu' })).not.toBeInTheDocument()
  })

  test('an officer ordinary task (no acceptance) still shows Xong', async () => {
    fetchJsonMock.mockResolvedValue({ tasks: [task({ needs_acceptance: false })] })
    render(<StaffTaskPanel role="officer" viewerId="u1" />)
    await screen.findByText('Đối chiếu phiếu cân tuần')
    expect(screen.getByRole('button', { name: 'Xong' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Nộp kết quả' })).not.toBeInTheDocument()
  })

  test('with no acceptor AND a fallback flag, only the no-acceptor sentence shows', async () => {
    fetchJsonMock.mockResolvedValue({ tasks: [task({ id: 'a', needs_acceptance: true, awaiting_acceptance: true, outcome_vi: 'x', no_acceptor: true, acceptance_degraded: true })] })
    render(<StaffTaskPanel role="manager" viewerId="u1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Cả HTX' }))
    await screen.findByText('Đối chiếu phiếu cân tuần', { selector: 'h3' })
    expect(screen.getByText('Chưa ai có thể nghiệm thu việc này lúc này.')).toBeInTheDocument()
    expect(screen.queryByText(/nghiệm thu tạm/)).not.toBeInTheDocument()
  })

  test('the acceptance status lines are plain text, not live regions on each row', async () => {
    fetchJsonMock.mockResolvedValue({ tasks: [task({ id: 'a', needs_acceptance: true, awaiting_acceptance: true, outcome_vi: 'x', no_acceptor: true })] })
    render(<StaffTaskPanel role="manager" viewerId="u1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Cả HTX' }))
    const line = await screen.findByText('Chưa ai có thể nghiệm thu việc này lúc này.')
    expect(line).not.toHaveAttribute('role')
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  test('a 404 on accept shows the server message and reloads, so the dead row goes', async () => {
    fetchJsonMock.mockResolvedValue({ tasks: [task({ id: 't2', assignee_ref: 'user:u2', needs_acceptance: true, awaiting_acceptance: true, outcome_vi: 'Khớp' })] })
    render(<StaffTaskPanel role="manager" viewerId="u9" />)
    await screen.findByText('Đối chiếu phiếu cân tuần')
    fireEvent.click(screen.getByRole('button', { name: 'Chờ tôi nghiệm thu' }))
    await screen.findByText('Kết quả nộp: Khớp')
    fetchMock.mockResolvedValueOnce(apiError(404, 'NOT_FOUND', 'Không tìm thấy việc này.'))
    fetchJsonMock.mockResolvedValue({ tasks: [] })
    fireEvent.click(screen.getByRole('button', { name: 'Nghiệm thu' }))
    expect(await screen.findByText('Không tìm thấy việc này.')).toBeInTheDocument()
    expect(await screen.findByText('Chưa có việc nào chờ anh/chị nghiệm thu')).toBeInTheDocument()
  })

  test('a 409 on accept is said on the row and the list reloads', async () => {
    fetchJsonMock.mockResolvedValue({ tasks: [task({ id: 't2', assignee_ref: 'user:u2', needs_acceptance: true, awaiting_acceptance: true, outcome_vi: 'Khớp' })] })
    render(<StaffTaskPanel role="manager" viewerId="u9" />)
    await screen.findByText('Đối chiếu phiếu cân tuần')
    fireEvent.click(screen.getByRole('button', { name: 'Chờ tôi nghiệm thu' }))
    await screen.findByText('Kết quả nộp: Khớp')
    fetchMock.mockResolvedValueOnce(apiError(409, 'STAFF_TASK_TRANSITION', 'Việc này đã được nghiệm thu.'))
    fetchJsonMock.mockResolvedValue({ tasks: [task({ id: 't2', assignee_ref: 'user:u2', needs_acceptance: true, awaiting_acceptance: true, outcome_vi: 'Khớp' })] })
    fireEvent.click(screen.getByRole('button', { name: 'Nghiệm thu' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Việc vừa được cập nhật')
    expect(fetchJsonMock.mock.calls.length).toBeGreaterThan(2)
  })

  test('SELF_ACCEPTANCE_FORBIDDEN from accept shows its message on the row', async () => {
    fetchJsonMock.mockResolvedValue({ tasks: [task({ id: 't2', assignee_ref: 'user:u2', needs_acceptance: true, awaiting_acceptance: true, outcome_vi: 'Khớp' })] })
    render(<StaffTaskPanel role="manager" viewerId="u9" />)
    await screen.findByText('Đối chiếu phiếu cân tuần')
    fireEvent.click(screen.getByRole('button', { name: 'Chờ tôi nghiệm thu' }))
    fetchMock.mockResolvedValueOnce(apiError(403, 'SELF_ACCEPTANCE_FORBIDDEN', 'Người đã nộp việc không tự nghiệm thu được.'))
    fireEvent.click(await screen.findByRole('button', { name: 'Nghiệm thu' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Người đã nộp việc không tự nghiệm thu được.')
  })

  test('a 403 on submit shows the server message inside the dialog', async () => {
    render(<StaffTaskPanel role="accountant" viewerId="u1" />)
    await screen.findByText('Đối chiếu phiếu cân tuần')
    fireEvent.click(screen.getByRole('button', { name: 'Nộp kết quả' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Kết quả' } })
    fetchMock.mockResolvedValueOnce(apiError(403, 'FORBIDDEN', 'Đây không phải việc của bạn.'))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Nộp kết quả' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Đây không phải việc của bạn.')
  })

  test('an error inside the reject dialog stays in the dialog and keeps the reason', async () => {
    fetchJsonMock.mockResolvedValue({ tasks: [task({ id: 't2', assignee_ref: 'user:u2', needs_acceptance: true, awaiting_acceptance: true, outcome_vi: 'Khớp' })] })
    render(<StaffTaskPanel role="manager" viewerId="u9" />)
    await screen.findByText('Đối chiếu phiếu cân tuần')
    fireEvent.click(screen.getByRole('button', { name: 'Chờ tôi nghiệm thu' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Trả lại' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Thiếu ảnh' } })
    fetchMock.mockResolvedValueOnce(apiError(403, 'NOT_ACCEPTOR', 'Bạn không phải người chịu trách nhiệm nghiệm thu bước này.'))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Trả lại việc' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Bạn không phải người chịu trách nhiệm')
    expect(within(dialog).getByRole('textbox')).toHaveValue('Thiếu ảnh')
  })

  test('while a submit is in flight, Escape and the close button do not close the dialog or lose the text', async () => {
    render(<StaffTaskPanel role="accountant" viewerId="u1" />)
    await screen.findByText('Đối chiếu phiếu cân tuần')
    fireEvent.click(screen.getByRole('button', { name: 'Nộp kết quả' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Khớp 12 phiếu' } })
    fetchMock.mockReturnValueOnce(new Promise(() => undefined))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Nộp kết quả' }))
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Đóng' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(within(screen.getByRole('dialog')).getByRole('textbox')).toHaveValue('Khớp 12 phiếu')
  })

  test('a double click on submit sends once', async () => {
    render(<StaffTaskPanel role="accountant" viewerId="u1" />)
    await screen.findByText('Đối chiếu phiếu cân tuần')
    fireEvent.click(screen.getByRole('button', { name: 'Nộp kết quả' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Khớp' } })
    fetchMock.mockReturnValueOnce(new Promise(() => undefined))
    const send = within(dialog).getByRole('button', { name: 'Nộp kết quả' })
    fireEvent.click(send)
    fireEvent.click(send)
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/submit'))).toHaveLength(1)
  })

  test('a 409 on submit closes the dialog, reloads, and says the task changed on the panel', async () => {
    render(<StaffTaskPanel role="accountant" viewerId="u1" />)
    await screen.findByText('Đối chiếu phiếu cân tuần')
    fireEvent.click(screen.getByRole('button', { name: 'Nộp kết quả' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Kết quả' } })
    fetchMock.mockResolvedValueOnce(apiError(409, 'STAFF_TASK_TRANSITION', 'Việc này đã được nộp.'))
    fetchJsonMock.mockResolvedValue({ tasks: [] })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Nộp kết quả' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await screen.findByRole('alert')).toHaveTextContent('Việc vừa được cập nhật')
    expect(await screen.findByText('Chưa có việc nào')).toBeInTheDocument()
  })
})

describe('round 1: a 404 in a dialog closes it and reloads', () => {
  test('a 404 on submit closes the dialog, reloads and says the task is gone', async () => {
    render(<StaffTaskPanel role="accountant" viewerId="u1" />)
    await screen.findByText('Đối chiếu phiếu cân tuần')
    fireEvent.click(screen.getByRole('button', { name: 'Nộp kết quả' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Kết quả' } })
    fetchMock.mockResolvedValueOnce(apiError(404, 'NOT_FOUND', 'Không tìm thấy việc này.'))
    fetchJsonMock.mockResolvedValue({ tasks: [] })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Nộp kết quả' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await screen.findByRole('alert')).toHaveTextContent('Không tìm thấy việc này.')
    expect(await screen.findByText('Chưa có việc nào')).toBeInTheDocument()
  })

  test('a 404 on reject closes the reject dialog and reloads the acceptor list', async () => {
    fetchJsonMock.mockResolvedValue({ tasks: [task({ id: 't2', assignee_ref: 'user:u2', needs_acceptance: true, awaiting_acceptance: true, outcome_vi: 'Khớp' })] })
    render(<StaffTaskPanel role="manager" viewerId="u9" />)
    await screen.findByText('Đối chiếu phiếu cân tuần')
    fireEvent.click(screen.getByRole('button', { name: 'Chờ tôi nghiệm thu' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Trả lại' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Thiếu ảnh' } })
    fetchMock.mockResolvedValueOnce(apiError(404, 'NOT_FOUND', 'Không tìm thấy việc này.'))
    fetchJsonMock.mockResolvedValue({ tasks: [] })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Trả lại việc' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await screen.findByRole('alert')).toHaveTextContent('Không tìm thấy việc này.')
    expect(await screen.findByText('Chưa có việc nào chờ anh/chị nghiệm thu')).toBeInTheDocument()
  })
})
