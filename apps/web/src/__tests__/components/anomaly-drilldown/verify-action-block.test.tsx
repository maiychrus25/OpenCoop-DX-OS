// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import { VerifyActionBlock, type HypothesisWithAction } from '@/components/features/anomaly-drilldown/VerifyActionBlock'
import { AnomalyDrilldownPanel } from '@/components/features/anomaly-drilldown/AnomalyDrilldownPanel'
import { redirectToLogin } from '@/lib/api/redirect-to-login'

jest.mock('@/lib/api/redirect-to-login', () => ({ redirectToLogin: jest.fn() }))

const fetchMock = jest.fn()
global.fetch = fetchMock as never

const WINDOW = { from: '2026-11-27', to: '2026-12-03', time_zone: 'Asia/Ho_Chi_Minh' }
const hypothesis = (over: Record<string, unknown> = {}) => ({
  hypothesis_id: 'ticket.void_rate:2026-11-27..2026-12-03', kpi_id: 'ticket.void_rate', state: 'ok', data_status: 'real',
  observed: { window: WINDOW },
  verification_action: { title_vi: 'Đối chiếu 3 phiếu hủy với sổ cân tay', owner_role: 'accountant' },
  action: null,
  ...over,
}) as unknown as HypothesisWithAction

const TASK = { id: 't-1', status: 'open', href: '/accountant/tasks' }
const PEOPLE = { owner_role: 'accountant', assignees: [{ ref: 'u-1', name: 'Lan' }, { ref: 'u-2', name: 'Mai' }] }
const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body })
const OLD_SENTENCE = /không tạo việc/

// 2026-12-03 18:00 UTC is 2026-12-04 01:00 in Vietnam; the suite runs in UTC, whose day is 2026-12-03.
beforeEach(() => {
  jest.useFakeTimers({
    now: new Date('2026-12-03T18:00:00Z'),
    doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask'],
  })
  fetchMock.mockReset()
  ;(redirectToLogin as jest.Mock).mockReset()
})
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks() })

async function openForm(over: Record<string, unknown> = {}, people: unknown = json(200, { data: PEOPLE })) {
  fetchMock.mockResolvedValueOnce(people)
  render(<VerifyActionBlock data={hypothesis(over)} role="manager" />)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Mở việc kiểm chứng' })) })
  return screen
}
async function chooseAndSend(name = 'Mai') {
  fireEvent.change(await screen.findByLabelText('Người phụ trách'), { target: { value: name === 'Mai' ? 'u-2' : 'u-1' } })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Giao việc' })) })
}
const submitAlert = () => document.querySelectorAll('form [role="alert"]')[document.querySelectorAll('form [role="alert"]').length - 1] as HTMLElement

describe('a task already exists (state A)', () => {
  test('a manager sees the sentence, the state in words, the name and the link, and no button', () => {
    render(<VerifyActionBlock data={hypothesis({ action: { proposal_status: 'executed', task: { ...TASK, status: 'in_progress', href: '/manager/tasks', assignee_name: 'Lan' } } })} role="manager" />)
    expect(screen.getByText('Đã có việc kiểm chứng cho kỳ này.')).toBeInTheDocument()
    expect(screen.getByText('Trạng thái: Đang làm.')).toBeInTheDocument()
    expect(screen.getByText('Người phụ trách: Lan')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Mở Việc của tôi' })).toHaveAttribute('href', '/manager/tasks')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(OLD_SENTENCE)
  })

  test.each(['accountant', 'officer'] as const)('%s sees no name and their own link', (role) => {
    render(<VerifyActionBlock data={hypothesis({ action: { proposal_status: 'executed', task: { ...TASK, href: `/${role}/tasks` } } })} role={role} />)
    expect(screen.getByText('Đã có việc kiểm chứng cho kỳ này.')).toBeInTheDocument()
    expect(screen.queryByText(/Người phụ trách:/)).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Mở Việc của tôi' })).toHaveAttribute('href', `/${role}/tasks`)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})

describe('a request is waiting (state B) and the description only (state D)', () => {
  test('the waiting sentence, no button', () => {
    render(<VerifyActionBlock data={hypothesis({ action: { proposal_status: 'pending', task: null } })} role="manager" />)
    expect(screen.getByText('Yêu cầu mở việc kiểm chứng đang chờ xử lý.')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  test.each(['accountant', 'officer'] as const)('%s sees the description and no button', (role) => {
    render(<VerifyActionBlock data={hypothesis()} role={role} />)
    expect(screen.getByText('Đây chỉ là mô tả. Trưởng hợp tác xã mở được việc kiểm chứng từ màn hình này.')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(OLD_SENTENCE)
  })

  test('a manager with thin evidence sees the plain description and no button', () => {
    render(<VerifyActionBlock data={hypothesis({ state: 'insufficient_evidence' })} role="manager" />)
    expect(screen.getByText(/Chưa đủ dữ liệu để mở việc kiểm chứng cho kỳ này\./)).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(OLD_SENTENCE)
  })

  test('no verification_action: nothing is shown', () => {
    const { container } = render(<VerifyActionBlock data={hypothesis({ verification_action: null })} role="manager" />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('the form (state C)', () => {
  test('the button opens the form with one assignees request, the names, the due day in Vietnam time and the range', async () => {
    await openForm()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/anomaly/drilldown/assignees?signal=ticket.void_rate')
    const select = await screen.findByLabelText('Người phụ trách')
    expect(select).toHaveValue('')
    expect(within(select).getByRole('option', { name: 'Chọn người phụ trách' })).toBeDisabled()
    expect(within(select).getAllByRole('option').map((option) => option.textContent)).toEqual(['Chọn người phụ trách', 'Lan', 'Mai'])
    const due = screen.getByLabelText('Hạn hoàn thành')
    expect(due).toHaveValue('2026-12-07')
    expect(due).toHaveAttribute('min', '2026-12-04')
    expect(due).toHaveAttribute('max', '2027-02-02')
    expect(screen.getByText('Tên việc và điều kiện hoàn thành do hệ thống đặt theo số của kỳ này. Bạn chỉ chọn người phụ trách và hạn.')).toBeInTheDocument()
    expect(document.querySelectorAll('form input[type="text"], form textarea')).toHaveLength(0)
    expect(screen.getByRole('button', { name: 'Giao việc' })).toBeDisabled()
  })

  test('a day outside the range shows a sentence tied to the field and disables the button', async () => {
    await openForm()
    fireEvent.change(await screen.findByLabelText('Người phụ trách'), { target: { value: 'u-1' } })
    const due = screen.getByLabelText('Hạn hoàn thành')
    expect(screen.getByRole('button', { name: 'Giao việc' })).toBeEnabled()
    for (const day of ['2026-12-03', '2027-02-03', '']) {
      fireEvent.change(due, { target: { value: day } })
      expect(due).toHaveAttribute('aria-invalid', 'true')
      const note = document.getElementById(due.getAttribute('aria-describedby') as string) as HTMLElement
      expect(note.textContent).not.toBe('')
      expect(screen.getByRole('button', { name: 'Giao việc' })).toBeDisabled()
    }
    fireEvent.change(due, { target: { value: '2027-02-02' } })
    expect(due).not.toHaveAttribute('aria-invalid')
    expect(screen.getByRole('button', { name: 'Giao việc' })).toBeEnabled()
  })

  test('the assignees request failing shows the sentence and Thử lại asks again', async () => {
    await openForm({}, json(503, { error: { code: 'POLICY_CHECK_UNAVAILABLE', message: 'x' } }))
    expect(await screen.findByText('Chưa hỏi được danh sách thành viên. Vui lòng thử lại sau.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Giao việc' })).not.toBeInTheDocument()
    fetchMock.mockResolvedValueOnce(json(200, { data: PEOPLE }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Thử lại' })) })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(await screen.findByLabelText('Người phụ trách')).toBeInTheDocument()
  })

  test('a network failure of the assignees request shows the same sentence', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    render(<VerifyActionBlock data={hypothesis()} role="manager" />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Mở việc kiểm chứng' })) })
    expect(await screen.findByText('Chưa hỏi được danh sách thành viên. Vui lòng thử lại sau.')).toBeInTheDocument()
  })

  test('an empty list shows the role sentence and no submit', async () => {
    await openForm({}, json(200, { data: { owner_role: 'officer', assignees: [] } }))
    expect(await screen.findByText('Chưa có cán bộ nào đang hoạt động để nhận việc này.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Giao việc' })).not.toBeInTheDocument()
  })

  test('Hủy closes the form and returns focus to the button', async () => {
    await openForm()
    await screen.findByLabelText('Người phụ trách')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Hủy' })) })
    expect(screen.queryByLabelText('Người phụ trách')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Mở việc kiểm chứng' })).toHaveFocus()
  })
})

describe('submitting', () => {
  test('the body has exactly the five keys, the window of the answer on screen and the chosen values', async () => {
    await openForm()
    fetchMock.mockResolvedValueOnce(json(201, { data: { hypothesis_id: 'h', proposal: { id: 'p', status: 'executed' }, task: { id: 't-9', status: 'open' } } }))
    await chooseAndSend('Mai')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toBe('/api/anomaly/drilldown/actions')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ signal: 'ticket.void_rate', from: '2026-11-27', to: '2026-12-03', assignee_ref: 'u-2', due_date: '2026-12-07' })
  })

  test('201 shows state A with the chosen name, announces it and moves focus to the sentence', async () => {
    await openForm()
    fetchMock.mockResolvedValueOnce(json(201, { data: { task: { id: 't-9', status: 'open' } } }))
    await chooseAndSend('Mai')
    const sentence = await screen.findByText('Đã có việc kiểm chứng cho kỳ này.')
    expect(sentence).toHaveFocus()
    expect(screen.getByText('Người phụ trách: Mai')).toBeInTheDocument()
    expect(screen.getByText('Trạng thái: Chưa làm.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Mở Việc của tôi' })).toHaveAttribute('href', '/manager/tasks')
    expect(screen.getByRole('status')).toHaveTextContent('Đã mở việc kiểm chứng.')
    expect(screen.queryByLabelText('Người phụ trách')).not.toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  test('200 with a task is state A; 200 with task null is state B', async () => {
    await openForm()
    fetchMock.mockResolvedValueOnce(json(200, { data: { task: null } }))
    await chooseAndSend()
    expect(await screen.findByText('Yêu cầu mở việc kiểm chứng đang chờ xử lý.')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  test('a second press while a request is open sends nothing', async () => {
    await openForm()
    fetchMock.mockReturnValueOnce(new Promise(() => undefined))
    fireEvent.change(await screen.findByLabelText('Người phụ trách'), { target: { value: 'u-1' } })
    const form = document.querySelector('form') as HTMLFormElement
    act(() => { fireEvent.submit(form); fireEvent.submit(form) })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  test.each([
    [422, { error: { code: 'ANOMALY_THIN_EVIDENCE', message: 'Chưa đủ dữ liệu theo máy chủ.' } }, 'Chưa đủ dữ liệu theo máy chủ.'],
    [400, { error: { code: 'VALIDATION_ERROR', message: 'Hạn không hợp lệ theo máy chủ.' } }, 'Hạn không hợp lệ theo máy chủ.'],
    [422, {}, 'Chưa mở được việc kiểm chứng. Vui lòng kiểm tra lại.'],
    [409, {}, 'Một yêu cầu khác cho kỳ này đang được xử lý. Vui lòng thử lại sau ít phút.'],
    [503, {}, 'Chưa hỏi được danh sách thành viên. Vui lòng thử lại sau.'],
    [403, {}, 'Vai của bạn không mở được việc kiểm chứng.'],
    [404, {}, 'Tính năng này chưa mở.'],
    [500, {}, 'Chưa mở được việc kiểm chứng. Vui lòng thử lại sau.'],
  ])('status %s shows its sentence and keeps the form and the chosen values', async (status, body, sentence) => {
    await openForm()
    fetchMock.mockResolvedValueOnce(json(status, body))
    fireEvent.change(await screen.findByLabelText('Hạn hoàn thành'), { target: { value: '2026-12-10' } })
    await chooseAndSend('Mai')
    expect(submitAlert()).toHaveTextContent(sentence)
    expect(screen.getByLabelText('Người phụ trách')).toHaveValue('u-2')
    expect(screen.getByLabelText('Hạn hoàn thành')).toHaveValue('2026-12-10')
    expect(screen.getByRole('button', { name: 'Giao việc' })).toBeEnabled()
  })

  test('a network failure shows the generic sentence and keeps the form', async () => {
    await openForm()
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    await chooseAndSend()
    expect(submitAlert()).toHaveTextContent('Chưa mở được việc kiểm chứng. Vui lòng thử lại sau.')
    expect(screen.getByLabelText('Người phụ trách')).toHaveValue('u-2')
  })

  test('401 leaves for the login page', async () => {
    await openForm()
    fetchMock.mockResolvedValueOnce(json(401, {}))
    await chooseAndSend()
    expect(redirectToLogin).toHaveBeenCalledTimes(1)
  })

  test('nothing is written to the browser storage', async () => {
    const local = jest.spyOn(Storage.prototype, 'setItem')
    await openForm()
    fetchMock.mockResolvedValueOnce(json(201, { data: { task: { id: 't-9', status: 'open' } } }))
    await chooseAndSend()
    await screen.findByText('Đã có việc kiểm chứng cho kỳ này.')
    expect(local).not.toHaveBeenCalled()
  })
})

describe('inside the panel', () => {
  test('a new answer resets the block', async () => {
    const answer = (id: string) => json(200, { data: { ...hypothesis({ hypothesis_id: id }), correlated_drivers: [], confounders: [], evidence_refs: [], observed: {
      numerator: 3, denominator: 40, current_value: 0.075, baseline_value: 0.05, baseline_n: 38, baseline_unavailable_reason: null, window: WINDOW,
      baseline_window: { from: '2026-11-20', to: '2026-11-26', time_zone: 'Asia/Ho_Chi_Minh' } } } })
    fetchMock.mockResolvedValueOnce(answer('a')).mockResolvedValueOnce(json(200, { data: PEOPLE })).mockResolvedValueOnce(answer('b'))
    render(<AnomalyDrilldownPanel signals={['ticket.void_rate']} role="manager" />)
    fireEvent.click(screen.getByRole('button', { name: 'Xem' }))
    const openButton = await screen.findByRole('button', { name: 'Mở việc kiểm chứng' })
    await act(async () => { fireEvent.click(openButton) })
    expect(await screen.findByLabelText('Người phụ trách')).toBeInTheDocument()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Xem' })) })
    expect(await screen.findByRole('button', { name: 'Mở việc kiểm chứng' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Người phụ trách')).not.toBeInTheDocument()
  })
})
