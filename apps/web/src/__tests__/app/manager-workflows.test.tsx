// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { requireTenant } from '@/lib/api/tenant'
import ManagerWorkflowsPage from '@/app/manager/ai/workflows/page'

jest.mock('next/navigation', () => ({
  redirect: (path: string) => { throw new Error(path) },
}))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))

const tenant = jest.mocked(requireTenant)

beforeEach(() => {
  window.localStorage.clear()
  tenant.mockResolvedValue({ role: 'manager', htxCode: 'TC', userId: 'subject-1', htxProfileId: 'tc-profile' })
})

it('restricts server access and keeps the AI navigation scoped to the manager route', async () => {
  tenant.mockResolvedValue({ role: 'officer', htxCode: 'TC', userId: 'subject-1', htxProfileId: 'tc-profile' })
  await expect(ManagerWorkflowsPage()).rejects.toThrow('/unauthorized')

  tenant.mockResolvedValueOnce({ role: 'manager', htxCode: 'TC', userId: 'subject-1', htxProfileId: 'tc-profile' })
  render(await ManagerWorkflowsPage())
  expect(within(screen.getByRole('navigation', { name: 'Công cụ AI' })).getByRole('link', { name: 'Sơ đồ workflow' }))
    .toHaveAttribute('aria-current', 'page')
})

it('adds, edits and unlinks a node and restores the draft only for the same account and HTX', async () => {
  const user = userEvent.setup()
  const view = render(await ManagerWorkflowsPage())
  expect(screen.getByRole('button', { name: 'Tải JSON' })).toBeDisabled()
  await user.type(screen.getByLabelText('ID mini-app'), 'tea-shop')
  await user.type(screen.getByLabelText('Tên workflow'), 'draft-care')
  await user.click(screen.getByRole('button', { name: 'Webhook' }))
  await user.click(screen.getByRole('button', { name: 'Chờ' }))
  await user.clear(screen.getByLabelText('Tên bước'))
  await user.type(screen.getByLabelText('Tên bước'), 'Chờ khách')
  const graph = within(screen.getByRole('region', { name: 'Sơ đồ các bước' }))
  await user.click(graph.getByRole('button', { name: /Webhook/ }))
  await user.selectOptions(screen.getByLabelText('Nối đến'), '2. Chờ khách')
  await user.click(screen.getByRole('button', { name: 'Nối bước' }))
  expect(screen.getByRole('button', { name: 'Tải JSON' })).toBeEnabled()
  view.unmount()

  const restored = render(await ManagerWorkflowsPage())
  expect(screen.getByLabelText('Tên workflow')).toHaveValue('draft-care')
  expect(screen.getByRole('button', { name: 'Tải JSON' })).toBeEnabled()
  const restoredGraph = within(screen.getByRole('region', { name: 'Sơ đồ các bước' }))
  await user.click(restoredGraph.getByRole('button', { name: /Webhook/ }))
  await user.click(screen.getByRole('button', { name: 'Gỡ nối 2. Chờ khách' }))
  expect(screen.getByRole('button', { name: 'Tải JSON' })).toBeDisabled()
  await user.click(restoredGraph.getByRole('button', { name: /Chờ khách/ }))
  await user.click(screen.getByRole('button', { name: 'Xóa bước' }))
  expect(restoredGraph.queryByRole('button', { name: /Chờ khách/ })).not.toBeInTheDocument()
  restored.unmount()

  tenant.mockResolvedValueOnce({ role: 'manager', htxCode: 'SC', userId: 'subject-1', htxProfileId: 'sc-profile' })
  const otherTenant = render(await ManagerWorkflowsPage())
  expect(screen.getByLabelText('Tên workflow')).toHaveValue('')
  otherTenant.unmount()

  tenant.mockResolvedValueOnce({ role: 'manager', htxCode: 'TC', userId: 'subject-2', htxProfileId: 'tc-profile' })
  render(await ManagerWorkflowsPage())
  expect(screen.getByLabelText('Tên workflow')).toHaveValue('')
})

it('shows the draft-only notice before the controls, empty and filled, and no control suggests running or publishing', async () => {
  // Turns red when the notice text changes or moves below the controls, or when a button, link, switch, checkbox or menu item is named to run, enable, publish or install the draft, both before and after the draft can be exported ("Tải JSON" enabled).
  const notice = 'Bản nháp: chỉ lưu trên trình duyệt này, không chạy trên hệ thống. Muốn chạy thật phải đóng gói vào mini-app và cài lại.'
  const runWords = /chạy|run|publish|xuất bản|kích hoạt|activate|deploy|triển khai|phát hành|gửi|send|bật|cài|nạp/i
  // Exact role and accessible name only; an entry must be a navigation link of AgentNavigation that runs nothing.
  const exemptNames = [
    'link: Tự động hóa và cài đặt', // link of the AI section navigation to the settings page
  ]
  const expectNoRunControl = () => {
    const matches: string[] = []
    for (const role of ['button', 'link', 'switch', 'checkbox', 'menuitem'] as const) {
      screen.queryAllByRole(role, {
        name: (accessibleName) => {
          const control = `${role}: ${accessibleName}`
          if (runWords.test(accessibleName) && !exemptNames.some((exempt) => exempt === control)) matches.push(control)
          return false
        },
      })
    }
    expect(matches).toEqual([])
  }
  const user = userEvent.setup()
  const view = render(await ManagerWorkflowsPage())
  const banner = screen.getByText(notice)
  expect(banner.compareDocumentPosition(screen.getByLabelText('ID mini-app')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expectNoRunControl()
  await user.type(screen.getByLabelText('ID mini-app'), 'tea-shop')
  await user.type(screen.getByLabelText('Tên workflow'), 'draft-care')
  await user.click(screen.getByRole('button', { name: 'Webhook' }))
  await user.click(screen.getByRole('button', { name: 'Chờ' }))
  await user.click(within(screen.getByRole('region', { name: 'Sơ đồ các bước' })).getByRole('button', { name: /Webhook/ }))
  await user.selectOptions(screen.getByLabelText('Nối đến'), '2. Chờ')
  await user.click(screen.getByRole('button', { name: 'Nối bước' }))
  expect(screen.getByRole('button', { name: 'Tải JSON' })).toBeEnabled()
  expect(screen.getByText(notice)).toBeInTheDocument()
  expectNoRunControl()
  view.unmount()
})
