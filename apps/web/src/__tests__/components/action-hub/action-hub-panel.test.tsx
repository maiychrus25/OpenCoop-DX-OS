// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import { ActionHubPanel } from '@/components/features/action-hub/ActionHubPanel'
import type { ActionHub } from '@/application/action-hub/GetActionHubUseCase'

const fetchMock = jest.fn()
global.fetch = fetchMock as never

const item = (overrides: Record<string, unknown> = {}) => ({
  id: 't1', kind: 'task', titleVi: 'Gọi lại khách hỏi giá', dueDate: '2026-12-03', overdue: false, ownerVi: 'An', goalKey: null, goalLabelVi: null,
  href: '/officer/tasks/t1', action: 'start_task', dataStatus: 'real', createdAt: null, ...overrides,
})
const block = (key: string, state: string, items: unknown[] = [], partial = false) => ({ key, state, items, partial })
const kpi = (overrides: Record<string, unknown> = {}) => ({
  id: 'leaf_net_kg_today', labelVi: 'Chè tươi thu mua hôm nay', kind: 'lagging', value: 95, unit: 'kg', decisionVi: 'Hôm nay thu mua nhiều hay ít hơn hôm qua?',
  ownerRoleVi: 'Người phụ trách thu mua', drillDownHref: '/manager/leaf-tickets', asOf: '2026-12-04T03:00:00.000Z', dataStatus: 'real', ...overrides,
})
const hub = (overrides: Record<string, unknown> = {}): ActionHub => {
  const blocks = [block('tasks_mine', 'ok', [item()]), block('tasks_to_accept', 'not_applicable'), block('proposals_to_decide', 'empty'), block('care_at_risk', 'not_applicable'), block('board_alerts', 'not_applicable')]
  return { role: 'officer', asOf: '2026-12-04T03:00:00.000Z', neutral: false, blocks, top: [item()], kpis: [], ...overrides } as unknown as ActionHub
}
const reply = (status: number, body: unknown = {}) => ({ ok: status < 400, status, json: async () => body })
const readyWith = (value: ActionHub) => fetchMock.mockResolvedValueOnce(reply(200, { data: value }))

beforeEach(() => {
  jest.clearAllMocks()
})

describe('ActionHubPanel, whole-screen states', () => {
  test('loading shows a status line and the heading before the answer comes', async () => {
    fetchMock.mockReturnValueOnce(new Promise(() => undefined))
    render(<ActionHubPanel />)
    expect(screen.getByRole('heading', { name: 'Việc cần làm trước' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Đang tải việc cần làm trước...')
    expect(screen.getByRole('status').closest('[aria-busy="true"]')).toBeNull()
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull()
    expect(fetchMock).toHaveBeenCalledWith('/api/action-hub')
  })

  test('a failed read is one message with a retry that reads again', async () => {
    fetchMock.mockResolvedValueOnce(reply(500, {}))
    render(<ActionHubPanel />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Chưa tải được việc cần làm trước')
    readyWith(hub())
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    expect((await screen.findAllByRole('link', { name: 'Bắt đầu' }))[0]).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  test('a 403 is a plain sentence with no technical text', async () => {
    fetchMock.mockResolvedValueOnce(reply(403, { error: { code: 'FORBIDDEN' } }))
    const { container } = render(<ActionHubPanel />)
    expect(await screen.findByText('Vai trò này không có danh sách việc cần làm trước.')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(container.textContent).not.toMatch(/FORBIDDEN|403|HTTP/)
  })
})

describe('ActionHubPanel, the top three and the actions', () => {
  test('the top items are links to their href and the list has at most three items', async () => {
    const top = [item({ id: 'a', titleVi: 'Việc một', href: '/officer/tasks/a' }), item({ id: 'b', titleVi: 'Việc hai', href: '/officer/tasks/b' }), item({ id: 'c', titleVi: 'Việc ba', href: '/officer/tasks/c' })]
    readyWith(hub({ top, blocks: [block('tasks_mine', 'ok', top)] }))
    render(<ActionHubPanel />)
    const list = await screen.findByRole('list', { name: 'Danh sách việc ưu tiên' })
    const links = within(list).getAllByRole('link')
    expect(links).toHaveLength(3)
    expect(links[0]).toHaveAttribute('href', '/officer/tasks/a')
    expect(links[2]).toHaveAttribute('href', '/officer/tasks/c')
  })

  test('the due date, the overdue mark and the owner show on the item', async () => {
    readyWith(hub({ top: [item({ overdue: true })], blocks: [block('tasks_mine', 'ok', [item({ overdue: true })])] }))
    render(<ActionHubPanel />)
    const list = await screen.findByRole('list', { name: 'Danh sách việc ưu tiên' })
    expect(within(list).getByText('Hạn: 03/12/2026')).toBeInTheDocument()
    expect(within(list).getByText('Quá hạn')).toBeInTheDocument()
    expect(within(list).getByText('Người phụ trách: An')).toBeInTheDocument()
  })

  test.each([
    ['start_task', 'Bắt đầu'],
    ['submit_task', 'Gửi nghiệm thu'],
    ['complete_task', 'Đánh dấu xong'],
    ['accept_task', 'Nghiệm thu'],
    ['decide_proposal', 'Xem và quyết định'],
    ['open_conversation', 'Mở hội thoại'],
    ['open_record', 'Xem hồ sơ'],
  ])('the action %s is a link with the text %s', async (action, text) => {
    readyWith(hub({ top: [item({ action })], blocks: [block('tasks_mine', 'ok', [item({ action })])] }))
    render(<ActionHubPanel />)
    expect((await screen.findAllByRole('link', { name: text }))[0]).toHaveAttribute('href', '/officer/tasks/t1')
  })

  test.each([
    ['wait_for_acceptance', 'Đang chờ nghiệm thu'],
    ['wait_for_approval', 'Đang chờ người thứ hai duyệt'],
  ])('the wait action %s is shown as waiting text, never a link', async (action, text) => {
    readyWith(hub({ top: [item({ action })], blocks: [block('tasks_mine', 'ok', [item({ action })])] }))
    render(<ActionHubPanel />)
    expect((await screen.findAllByText(text))[0]).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: text })).not.toBeInTheDocument()
  })
})

describe('ActionHubPanel, the blocks', () => {
  test('blocks come in the answer order, with their own headings, and not_applicable is not rendered', async () => {
    readyWith(hub({
      blocks: [
        block('tasks_mine', 'ok', [item()]),
        block('tasks_to_accept', 'not_applicable'),
        block('proposals_to_decide', 'empty'),
        block('care_at_risk', 'not_applicable'),
        block('board_alerts', 'ok', [item({ id: 'alert:x', kind: 'board_alert', titleVi: 'Giá chưa công bố', href: '/manager/bulletin', action: 'open_record' })]),
      ],
    }))
    render(<ActionHubPanel />)
    const mine = await screen.findByRole('heading', { name: 'Việc của tôi' })
    const proposals = screen.getByRole('heading', { name: 'Đề xuất chờ quyết định' })
    const alerts = screen.getByRole('heading', { name: 'Cảnh báo bảng điều hành' })
    expect(mine.compareDocumentPosition(proposals) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(proposals.compareDocumentPosition(alerts) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Việc chờ tôi nghiệm thu' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Phiếu chăm sóc khách cần xử lý' })).not.toBeInTheDocument()
    expect(screen.getByText('Hiện không có mục nào.')).toBeInTheDocument()
  })

  test('one block in error shows its line and the others stay', async () => {
    readyWith(hub({
      blocks: [block('tasks_mine', 'error'), block('proposals_to_decide', 'ok', [item({ id: 'p1', titleVi: 'Đề xuất còn mở', href: '/officer/ai', action: 'decide_proposal' })])],
    }))
    render(<ActionHubPanel />)
    const section = (await screen.findByRole('heading', { name: 'Việc của tôi' })).closest('section') as HTMLElement
    expect(within(section).getByRole('alert')).toHaveTextContent('Chưa tải được mục này.')
    expect(within(section).getByRole('button', { name: 'Thử lại' })).toBeInTheDocument()
    expect(screen.getByText('Đề xuất còn mở')).toBeInTheDocument()
  })

  test('partial adds one line and a link to the full page for that kind of item', async () => {
    readyWith(hub({ role: 'manager', blocks: [block('tasks_mine', 'ok', [item()], true), block('board_alerts', 'ok', [item({ id: 'alert:y', kind: 'board_alert', href: '/manager/bulletin', action: 'open_record' })], true)] }))
    render(<ActionHubPanel />)
    const mine = (await screen.findByRole('heading', { name: 'Việc của tôi' })).closest('section') as HTMLElement
    expect(within(mine).getByText('Danh sách chưa đầy đủ.')).toBeInTheDocument()
    expect(within(mine).getByRole('link', { name: 'Xem đầy đủ' })).toHaveAttribute('href', '/manager/tasks')
    const alerts = screen.getByRole('heading', { name: 'Cảnh báo bảng điều hành' }).closest('section') as HTMLElement
    expect(within(alerts).getByText('Danh sách chưa đầy đủ.')).toBeInTheDocument()
    expect(within(alerts).queryByRole('link', { name: 'Xem đầy đủ' })).not.toBeInTheDocument()
  })
})

describe('ActionHubPanel, the KPI cards', () => {
  test('a null value says so and never shows 0; the kind, decision, owner, time and link show', async () => {
    readyWith(hub({ role: 'manager', kpis: [kpi({ id: 'a', labelVi: 'Đơn bán sỉ quá hạn', value: null, dataStatus: 'insufficient_evidence', kind: 'leading', ownerRoleVi: null }), kpi({ id: 'b', value: '1235000', unit: 'VND', kind: 'lagging', decisionVi: 'Cần chuẩn bị bao nhiêu tiền?', ownerRoleVi: 'Kế toán' })] }))
    render(<ActionHubPanel />)
    expect(await screen.findByText('Chưa có số liệu')).toBeInTheDocument()
    const card = screen.getByRole('heading', { name: 'Đơn bán sỉ quá hạn', level: 4 }).closest('article') as HTMLElement
    expect(within(card).getByText('Chưa có số liệu')).toBeInTheDocument()
    expect(card.textContent?.split(/\s+/)).not.toContain('0')
    expect(within(card).queryByText(/^0(\s|$)/)).toBeNull()
    expect(screen.getByText('Chỉ số dẫn dắt')).toBeInTheDocument()
    expect(screen.getByText('Chỉ số kết quả')).toBeInTheDocument()
    expect(screen.getByText('1.235.000')).toBeInTheDocument()
    expect(screen.getByText('VND')).toBeInTheDocument()
    expect(screen.getByText('Hôm nay thu mua nhiều hay ít hơn hôm qua?')).toBeInTheDocument()
    expect(screen.getByText('Người chịu trách nhiệm: Kế toán')).toBeInTheDocument()
    expect(screen.getAllByText(/^Người chịu trách nhiệm/)).toHaveLength(1)
    expect(screen.getAllByText(/^Cập nhật: \d{2}\/\d{2}\/\d{4}/)[0]).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: /Xem chi tiết/ })[0]).toHaveAttribute('href', '/manager/leaf-tickets')
  })

  test('a KPI with a real value shows no data-status label; the other two labels are text', async () => {
    readyWith(hub({ role: 'manager', kpis: [kpi({ id: 'r', dataStatus: 'real' }), kpi({ id: 's', dataStatus: 'synthetic' }), kpi({ id: 'i', dataStatus: 'insufficient_evidence' })] }))
    render(<ActionHubPanel />)
    expect(await screen.findByText('Dữ liệu mẫu')).toBeInTheDocument()
    expect(screen.getByText('Chưa đủ bằng chứng')).toBeInTheDocument()
    expect(screen.getAllByText(/Dữ liệu mẫu|Chưa đủ bằng chứng/)).toHaveLength(2)
  })

  test('the officer answer has no money item and the screen adds none', async () => {
    readyWith(hub({ role: 'officer', kpis: [] }))
    const { container } = render(<ActionHubPanel />)
    await screen.findAllByText('Gọi lại khách hỏi giá')
    expect(screen.queryByRole('heading', { name: 'Chỉ số chính' })).not.toBeInTheDocument()
    expect(container.textContent).not.toMatch(/VND|đồng/)
  })
})

describe('ActionHubPanel, zero-app mode', () => {
  test('a neutral answer has no tea wording, no KPI row, and still shows tasks and proposals', async () => {
    readyWith(hub({
      neutral: true, kpis: [kpi({ id: 'leaf_net_kg_today' }), kpi({ id: 'member_payable_total_vnd', labelVi: 'Tổng phải trả xã viên', unit: 'VND' })],
      blocks: [block('tasks_mine', 'ok', [item()]), block('proposals_to_decide', 'ok', [item({ id: 'p1', titleVi: 'Đề xuất trung lập', href: '/officer/ai', action: 'decide_proposal' })]), block('care_at_risk', 'empty'), block('board_alerts', 'not_applicable')],
    }))
    const { container } = render(<ActionHubPanel />)
    expect(await screen.findByText('Đề xuất trung lập')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Chỉ số chính' })).not.toBeInTheDocument()
    expect(screen.queryByText('Chè tươi thu mua hôm nay')).not.toBeInTheDocument()
    expect(screen.queryByText('Tổng phải trả xã viên')).not.toBeInTheDocument()
    expect(screen.queryAllByRole('link', { name: /Xem chi tiết/ })).toHaveLength(0)
    expect(container.textContent?.toLowerCase()).not.toContain('chè')
  })
})

describe('ActionHubPanel, order, links and retry', () => {
  test('the order is the top three, then the KPI cards, then the blocks', async () => {
    readyWith(hub({ kpis: [kpi()], blocks: [block('tasks_mine', 'ok', [item()])] }))
    render(<ActionHubPanel />)
    const top = await screen.findByRole('list', { name: 'Danh sách việc ưu tiên' })
    const kpiHeading = screen.getByRole('heading', { name: 'Chỉ số chính' })
    const mine = screen.getByRole('heading', { name: 'Việc của tôi' })
    expect(top.compareDocumentPosition(kpiHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(kpiHeading.compareDocumentPosition(mine) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  test('each action link is described by its row title', async () => {
    readyWith(hub())
    render(<ActionHubPanel />)
    const link = (await screen.findAllByRole('link', { name: 'Bắt đầu' }))[0]
    const titleId = link.getAttribute('aria-describedby')
    expect(titleId).toBeTruthy()
    expect(document.getElementById(titleId as string)).toHaveTextContent('Gọi lại khách hỏi giá')
  })

  test('a block retry keeps the loaded answer on screen, marked busy, while it reads again', async () => {
    readyWith(hub({ top: [item()], blocks: [block('tasks_mine', 'ok', [item()]), block('proposals_to_decide', 'error')] }))
    render(<ActionHubPanel />)
    const proposals = (await screen.findByRole('heading', { name: 'Đề xuất chờ quyết định' })).closest('section') as HTMLElement
    fetchMock.mockReturnValueOnce(new Promise(() => undefined))
    fireEvent.click(within(proposals).getByRole('button', { name: 'Thử lại' }))
    expect(screen.getAllByText('Gọi lại khách hỏi giá').length).toBeGreaterThan(0)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(document.querySelector('[aria-busy="true"]')).toHaveTextContent('Gọi lại khách hỏi giá')
  })

  test('when the retried answer arrives, focus moves to the heading', async () => {
    readyWith(hub({ top: [], blocks: [block('proposals_to_decide', 'error')] }))
    render(<ActionHubPanel />)
    const retry = (await screen.findByRole('button', { name: 'Thử lại' }))
    readyWith(hub())
    fireEvent.click(retry)
    await screen.findAllByRole('link', { name: 'Bắt đầu' })
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Việc cần làm trước' })).toHaveFocus())
  })
})

describe('ActionHubPanel, skeleton shape and a failed block retry', () => {
  test('the loading skeleton draws the KPI row only when the page shows KPI cards', () => {
    fetchMock.mockReturnValueOnce(new Promise(() => undefined))
    const { unmount } = render(<ActionHubPanel kpiRow />)
    expect(screen.getByTestId('action-hub-kpi-skeleton')).toBeInTheDocument()
    unmount()
    fetchMock.mockReturnValueOnce(new Promise(() => undefined))
    render(<ActionHubPanel kpiRow={false} />)
    expect(screen.queryByTestId('action-hub-kpi-skeleton')).not.toBeInTheDocument()
  })

  test('a failed block retry keeps the loaded hub, names the failure once in that block, and leaves the retry reachable', async () => {
    readyWith(hub({ top: [item()], blocks: [block('tasks_mine', 'ok', [item()]), block('proposals_to_decide', 'error')] }))
    render(<ActionHubPanel />)
    const proposals = (await screen.findByRole('heading', { name: 'Đề xuất chờ quyết định' })).closest('section') as HTMLElement
    fetchMock.mockResolvedValueOnce(reply(500, {}))
    fireEvent.click(within(proposals).getByRole('button', { name: 'Thử lại' }))
    expect(await within(proposals).findByText('Chưa tải lại được mục này. Vui lòng thử lại sau.')).toBeInTheDocument()
    expect(within(proposals).getAllByRole('alert')).toHaveLength(1)
    expect(within(proposals).getByRole('button', { name: 'Thử lại' })).toBeEnabled()
    expect(screen.queryByText('Chưa tải được việc cần làm trước. Vui lòng thử lại.')).not.toBeInTheDocument()
    expect(screen.getAllByText('Gọi lại khách hỏi giá').length).toBeGreaterThan(0)
    expect(document.querySelector('[aria-busy="true"]')).toBeNull()
  })
})

describe('ActionHubPanel, the goal name on a task row', () => {
  const GOAL = 'Sản lượng chè tươi vụ xuân 2026 của hợp tác xã'

  test('a task with a goal name shows it in its row, in the top list and in a block list', async () => {
    const named = item({ goalLabelVi: GOAL, goalKey: 'yield_kg' })
    readyWith(hub({ top: [named], blocks: [block('tasks_mine', 'ok', [named])] }))
    const { container } = render(<ActionHubPanel />)
    const list = await screen.findByRole('list', { name: 'Danh sách việc ưu tiên' })
    const topRow = within(list).getByText(`Mục tiêu: ${GOAL}`).closest('li') as HTMLElement
    expect(topRow).toHaveTextContent('Gọi lại khách hỏi giá')
    const section = (await screen.findByRole('heading', { name: 'Việc của tôi' })).closest('section') as HTMLElement
    const blockRow = within(section).getByText(`Mục tiêu: ${GOAL}`).closest('li') as HTMLElement
    expect(blockRow).toHaveTextContent('Gọi lại khách hỏi giá')
    expect(container.textContent).not.toContain('yield_kg')
  })

  test('the goal name is one more span after the owner, as text, and never as markup', async () => {
    readyWith(hub({ top: [item({ goalLabelVi: '<b>Vụ xuân</b>' })] }))
    const { container } = render(<ActionHubPanel />)
    const list = await screen.findByRole('list', { name: 'Danh sách việc ưu tiên' })
    const goal = within(list).getByText('Mục tiêu: <b>Vụ xuân</b>')
    expect(goal.closest('p')?.lastElementChild).toBe(goal)
    expect(goal.previousElementSibling).toHaveTextContent('Người phụ trách: An')
    expect(container.querySelector('b')).toBeNull()
  })

  test.each([
    ['null', null],
    ['undefined', undefined],
    ['an empty string', ''],
    ['a blank string', '   '],
    ['a number', 42],
  ])('%s shows no goal text at all', async (_label, value) => {
    const row = item({ goalLabelVi: value })
    readyWith(hub({ top: [row], blocks: [block('tasks_mine', 'ok', [row])] }))
    const { container } = render(<ActionHubPanel />)
    await screen.findByRole('list', { name: 'Danh sách việc ưu tiên' })
    expect(container.textContent).not.toContain('Mục tiêu')
  })
})

