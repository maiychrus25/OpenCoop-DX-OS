// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import { OrphanTasksSection } from '@/components/features/staff-tasks/OrphanTasksSection'
import { StaffTaskPanel } from '@/components/features/staff-tasks/StaffTaskPanel'

const fetchJsonMock = jest.fn()
jest.mock('@/lib/api/fetch-json', () => ({
  fetchJson: (...args: unknown[]) => fetchJsonMock(...args),
  LOAD_FAILED_MESSAGE: 'Không thể tải dữ liệu. Vui lòng thử lại sau.',
}))
const fetchMock = jest.fn()
global.fetch = fetchMock as never

const orphan = (o: Record<string, unknown> = {}) => ({
  id: 'o1', title_vi: 'Đối chiếu phiếu cân', note_vi: null, due_date: '2026-12-01', status: 'open', assignee_ref: 'user:b1',
  assignee_name: 'Bình', source_kind: 'harvest.approve', source_session_id: null, conversation_href: null, created_at: '2026-11-30T00:00:00Z',
  outcome_vi: null, needs_acceptance: false, submitted_at: null, awaiting_acceptance: false, acceptance_degraded: null, no_acceptor: null,
  source_ref: null, orphan_reason: 'assignee_inactive', ...o,
})
const respond = (status: number, body: unknown = {}) => ({ ok: status < 400, status, json: async () => body })
const sentBody = (call: unknown[]) => JSON.parse((call[1] as { body: string }).body)
const assignees = { assignees: [{ ref: 'user:a1', name: 'An', role: 'officer' }, { ref: 'user:c1', name: 'Cường', role: 'officer' }] }

/** Routes the fetchJson calls: the panel's own list is empty so only the orphan section does work. */
function route(orphans: unknown[] | (() => Promise<unknown>)) {
  fetchJsonMock.mockImplementation(async (url: string) => {
    if (url === '/api/staff-tasks/orphans') return typeof orphans === 'function' ? orphans() : { orphans }
    if (url.startsWith('/api/staff-tasks/assignees')) return assignees
    return { tasks: [] }
  })
}
const orphanCalls = () => fetchJsonMock.mock.calls.filter((c) => c[0] === '/api/staff-tasks/orphans').length

beforeEach(() => {
  jest.clearAllMocks()
  route([])
})

describe('tasks left without an owner (manager, switch on)', () => {
  test('loading, then the calm empty line', async () => {
    fetchJsonMock.mockImplementation(async (url: string) => (url === '/api/staff-tasks/orphans' ? new Promise(() => undefined) : { tasks: [] }))
    render(<OrphanTasksSection />)
    expect(await screen.findByText('Đang tải việc...')).toBeInTheDocument()
  })

  test('empty list shows the calm line', async () => {
    route([])
    render(<OrphanTasksSection />)
    expect(await screen.findByText('Không có việc nào bị bỏ lại.')).toBeInTheDocument()
  })

  test('an error shows the message and Thử lại reads the list again', async () => {
    let fail = true
    route(async () => {
      if (fail) throw new Error('503')
      return { orphans: [orphan()] }
    })
    render(<OrphanTasksSection />)
    const section = (await screen.findByRole('heading', { name: 'Việc chưa có người phụ trách' })).closest('section') as HTMLElement
    expect(await within(section).findByRole('alert')).toHaveTextContent('Không thể tải dữ liệu')
    fail = false
    fireEvent.click(within(section).getByRole('button', { name: 'Thử lại' }))
    expect(await within(section).findByText('Đối chiếu phiếu cân')).toBeInTheDocument()
  })

  test('each task shows its orphan reason in plain Vietnamese; a single task gets only Giao lại', async () => {
    route([orphan(), orphan({ id: 'o2', title_vi: 'Chờ nghiệm thu', assignee_ref: 'user:a1', assignee_name: 'An', orphan_reason: 'no_acceptor' })])
    render(<OrphanTasksSection />)
    await screen.findByText('Đối chiếu phiếu cân')
    expect(screen.getByText('Người phụ trách đã rời HTX')).toBeInTheDocument()
    expect(screen.getByText('Chưa ai có thể nghiệm thu')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Giao tất cả việc của/ })).not.toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Giao lại' })).toHaveLength(2)
  })

  test('two tasks of a person who left get one bulk action; the confirm step names the count and the body is exact', async () => {
    route([
      orphan({ id: 'o1', title_vi: 'Việc một' }),
      orphan({ id: 'o2', title_vi: 'Việc hai' }),
    ])
    render(<OrphanTasksSection />)
    await screen.findByText('Việc một')
    fireEvent.click(screen.getByRole('button', { name: 'Giao tất cả việc của Bình cho ...' }))
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('option', { name: 'An' })
    expect(within(dialog).queryByRole('option', { name: 'Bình' })).not.toBeInTheDocument()
    const review = within(dialog).getByRole('button', { name: 'Xem lại' })
    expect(review).toBeDisabled()
    fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'user:a1' } })
    expect(review).toBeDisabled()
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Đã rời HTX' }))
    fireEvent.click(review)
    expect(within(dialog).getByText(/Giao 2 việc của Bình cho An\?/)).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()

    fetchMock.mockResolvedValueOnce(respond(200, { moved: [{ id: 'o1' }, { id: 'o2' }], remaining: 0, not_moved: [] }))
    route([])
    fireEvent.click(within(dialog).getByRole('button', { name: 'Giao 2 việc' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(fetchMock.mock.calls[0][0]).toBe('/api/staff-tasks/reassign-bulk')
    expect(sentBody(fetchMock.mock.calls[0])).toEqual({ from_ref: 'user:b1', to_ref: 'user:a1', reason_code: 'left_cooperative' })
    expect(await screen.findByText('Đã giao 2 việc của Bình cho An.')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(await screen.findByText('Không có việc nào bị bỏ lại.')).toBeInTheDocument()
    expect(orphanCalls()).toBeGreaterThanOrEqual(2)
  })

  test('a refused bulk move (for example 422) stays in the dialog with the server sentence', async () => {
    route([orphan({ id: 'o1' }), orphan({ id: 'o2' })])
    render(<OrphanTasksSection />)
    await screen.findAllByText('Đối chiếu phiếu cân')
    fireEvent.click(screen.getByRole('button', { name: 'Giao tất cả việc của Bình cho ...' }))
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('option', { name: 'An' })
    fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'user:a1' } })
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Vắng mặt, không làm được' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xem lại' }))
    fetchMock.mockResolvedValueOnce(respond(422, { error: { message: 'Người nhận không có trong danh sách cán bộ có tài khoản web.' } }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Giao 2 việc' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Người nhận không có trong danh sách cán bộ có tài khoản web.')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  test('a single orphan is handed over with its reason and the list is read again', async () => {
    route([orphan()])
    render(<OrphanTasksSection />)
    await screen.findByText('Đối chiếu phiếu cân')
    fireEvent.click(screen.getByRole('button', { name: 'Giao lại' }))
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByRole('option', { name: 'An' })
    fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'user:a1' } })
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Đổi vai trò hoặc phân công' }))
    fetchMock.mockResolvedValueOnce(respond(200, { task: orphan({ assignee_ref: 'user:a1' }) }))
    const before = orphanCalls()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Giao lại' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(fetchMock.mock.calls[0][0]).toBe('/api/staff-tasks/o1/reassign')
    expect(sentBody(fetchMock.mock.calls[0])).toEqual({ assignee_ref: 'user:a1', reason_code: 'role_change' })
    await waitFor(() => expect(orphanCalls()).toBe(before + 1))
  })
})

describe('the orphan section is for the manager only', () => {
  test('the officer and the accountant panels never call the orphan or bulk routes, even with the switch on', async () => {
    for (const role of ['officer', 'accountant'] as const) {
      jest.clearAllMocks()
      route([orphan()])
      const { unmount } = render(<StaffTaskPanel role={role} viewerId="u1" handoverEnabled />)
      expect(await screen.findByText('Chưa có việc nào')).toBeInTheDocument()
      expect(screen.queryByText('Việc chưa có người phụ trách')).not.toBeInTheDocument()
      expect(fetchJsonMock.mock.calls.map((c) => c[0])).not.toContain('/api/staff-tasks/orphans')
      expect(fetchMock).not.toHaveBeenCalled()
      unmount()
    }
  })
})
