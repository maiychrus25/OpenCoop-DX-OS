// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { TriageControls } from '@/components/features/workflow-runs/TriageControls'

const mockRefresh = jest.fn()
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }))

const RUN = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d'
const RETRY_OFF = 'Thử lại tự động đang tắt. Bạn vẫn có thể bỏ qua lượt này.'
const NOT_TRIAGEABLE = 'Lượt chạy này đã đổi trạng thái. Trang vừa được tải lại.'
const RUN_GONE = 'Lượt chạy này không còn tồn tại. Trang vừa được tải lại.'
const DONE = 'Đã ghi nhận xử lý. Trang vừa được tải lại.'
const GENERIC = 'Không thể xử lý lượt chạy này. Vui lòng thử lại.'
const RETRY_LABEL = 'Thử lại một lần'
const DISMISS_LABEL = 'Bỏ qua'

const fetchMock = jest.fn()

function reply(status: number, body: unknown) {
  return { ok: status < 400, status, json: async () => body }
}

function chooseReason(value = 'fixed_upstream') {
  fireEvent.change(screen.getByLabelText('Lý do'), { target: { value } })
}

beforeEach(() => {
  jest.clearAllMocks()
  global.fetch = fetchMock as unknown as typeof fetch
  fetchMock.mockResolvedValue(reply(200, { data: {} }))
})

describe('workflow run triage', () => {
  test('nothing is sent without a reason code', () => {
    render(<TriageControls runId={RUN} status="dead_letter" retryEnabled />)
    expect(screen.getByRole('button', { name: RETRY_LABEL })).toBeDisabled()
    expect(screen.getByRole('button', { name: DISMISS_LABEL })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: RETRY_LABEL }))
    fireEvent.click(screen.getByRole('button', { name: DISMISS_LABEL }))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test('the request is POST to the run\'s triage path with action and reason_code only', async () => {
    render(<TriageControls runId={RUN} status="dead_letter" retryEnabled />)
    chooseReason('fixed_upstream')
    fireEvent.click(screen.getByRole('button', { name: RETRY_LABEL }))
    await waitFor(() => expect(mockRefresh).toHaveBeenCalled())
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`/api/workflow-runs/${RUN}/triage`)
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ action: 'retry', reason_code: 'fixed_upstream' })
  })

  test('retry is disabled with its sentence when retrying is off', () => {
    render(<TriageControls runId={RUN} status="dead_letter" retryEnabled={false} />)
    chooseReason()
    expect(screen.getByRole('button', { name: RETRY_LABEL })).toBeDisabled()
    expect(screen.getByText(RETRY_OFF)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: DISMISS_LABEL })).toBeEnabled()
  })

  test('409 RUN_NOT_TRIAGEABLE shows its sentence and refreshes, and the sentence survives the run leaving its triage state', async () => {
    fetchMock.mockResolvedValue(reply(409, { error: { code: 'RUN_NOT_TRIAGEABLE', message: 'Lượt chạy này không còn ở trạng thái có thể xử lý.' } }))
    const { rerender } = render(<TriageControls runId={RUN} status="failed" retryEnabled />)
    chooseReason('duplicate')
    fireEvent.click(screen.getByRole('button', { name: DISMISS_LABEL }))
    expect(await screen.findByText(NOT_TRIAGEABLE)).toHaveAttribute('aria-live', 'polite')
    expect(mockRefresh).toHaveBeenCalledTimes(1)
    rerender(<TriageControls runId={RUN} status="dismissed" retryEnabled />)
    expect(screen.getByText(NOT_TRIAGEABLE)).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  test('409 RETRY_DISABLED shows its sentence, refreshes, and leaves retry disabled', async () => {
    fetchMock.mockResolvedValue(reply(409, { error: { code: 'RETRY_DISABLED', message: 'Thử lại tự động đang tắt.' } }))
    const { container } = render(<TriageControls runId={RUN} status="dead_letter" retryEnabled />)
    chooseReason()
    fireEvent.click(screen.getByRole('button', { name: RETRY_LABEL }))
    await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1))
    expect(document.querySelector('[aria-live]')).toHaveTextContent(RETRY_OFF)
    expect(screen.getByRole('button', { name: RETRY_LABEL })).toBeDisabled()
    expect((container.textContent ?? '').split(RETRY_OFF).length - 1).toBe(1)
  })

  test('404 from triage says the run no longer exists and refreshes', async () => {
    fetchMock.mockResolvedValue(reply(404, { error: { code: 'NOT_FOUND', message: 'Không tìm thấy.' } }))
    render(<TriageControls runId={RUN} status="failed" retryEnabled />)
    chooseReason()
    fireEvent.click(screen.getByRole('button', { name: DISMISS_LABEL }))
    expect(await screen.findByText(RUN_GONE)).toBeInTheDocument()
    expect(mockRefresh).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(GENERIC)).not.toBeInTheDocument()
  })

  test('a successful triage says one sentence and keeps focus in the region', async () => {
    render(<TriageControls runId={RUN} status="dead_letter" retryEnabled />)
    chooseReason()
    fireEvent.click(screen.getByRole('button', { name: RETRY_LABEL }))
    const region = await screen.findByText(DONE)
    expect(region).toHaveAttribute('aria-live', 'polite')
    expect(document.activeElement).toBe(region)
    expect(mockRefresh).toHaveBeenCalledTimes(1)
  })

  test('an unknown error shows the generic sentence, never the code', async () => {
    fetchMock.mockResolvedValue(reply(500, { error: { code: 'INTERNAL_ERROR', message: 'Internal Server Error' } }))
    render(<TriageControls runId={RUN} status="failed" retryEnabled />)
    chooseReason()
    fireEvent.click(screen.getByRole('button', { name: DISMISS_LABEL }))
    expect(await screen.findByText(GENERIC)).toBeInTheDocument()
    expect(screen.queryByText(/INTERNAL_ERROR/)).not.toBeInTheDocument()
    expect(mockRefresh).not.toHaveBeenCalled()
  })

  test('a double click sends one request', async () => {
    let finish: (value: unknown) => void = () => undefined
    fetchMock.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    render(<TriageControls runId={RUN} status="failed" retryEnabled />)
    chooseReason()
    const dismiss = screen.getByRole('button', { name: DISMISS_LABEL })
    act(() => {
      dismiss.click()
      dismiss.click()
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    finish(reply(200, { data: {} }))
    await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1))
  })

  test('while a request runs only the pressed button spins, and both keep their names', async () => {
    let finish: (value: unknown) => void = () => undefined
    fetchMock.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    render(<TriageControls runId={RUN} status="dead_letter" retryEnabled />)
    chooseReason()
    fireEvent.click(screen.getByRole('button', { name: RETRY_LABEL }))
    const retry = screen.getByRole('button', { name: RETRY_LABEL })
    const dismiss = screen.getByRole('button', { name: DISMISS_LABEL })
    expect(retry).toHaveAttribute('aria-busy', 'true')
    expect(dismiss).not.toHaveAttribute('aria-busy', 'true')
    expect(dismiss).toBeDisabled()
    finish(reply(200, { data: {} }))
    await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1))
  })

  test('the success sentence clears when the next action on the row starts', async () => {
    render(<TriageControls runId={RUN} status="dead_letter" retryEnabled />)
    chooseReason()
    fireEvent.click(screen.getByRole('button', { name: RETRY_LABEL }))
    await screen.findByText(DONE)
    let finish: (value: unknown) => void = () => undefined
    fetchMock.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    fireEvent.click(screen.getByRole('button', { name: DISMISS_LABEL }))
    expect(screen.queryByText(DONE)).not.toBeInTheDocument()
    finish(reply(200, { data: {} }))
    await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(2))
  })
})
