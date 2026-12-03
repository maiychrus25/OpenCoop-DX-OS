// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { AppShell } from '@/components/layout/AppShell/AppShell'
import { WorkspaceShell } from '@/components/layout/WorkspaceShell/WorkspaceShell'
import { LockScreen } from '@/components/layout/WorkspaceShell/LockScreen'
import type { NavItem } from '@/components/layout/Sidebar/Sidebar'

const mockPush = jest.fn()
let mockPathname = '/manager/dashboard'

jest.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: mockPush }),
}))

jest.mock('@/components/ui', () => ({
  NotificationBell: ({ role }: { role: string }) => <div data-testid={`bell-${role}`} />,
}))

jest.mock('@/components/layout/RoleSwitcher', () => ({
  RoleSwitcher: ({ active }: { active: string }) => <div data-testid={`role-switcher-${active}`} />,
}))

jest.mock('@/app/actions/signout-action', () => ({
  signOutAction: jest.fn(),
}))

const sampleNavItems: NavItem[] = [
  { label: 'Tổng quan', href: '/manager/dashboard', group: 'Vận hành', icon: <span aria-hidden="true">H</span> },
  { label: 'Ao nuôi', href: '/manager/apps/shrimp-farm/ponds', appName: 'Nuôi tôm', group: 'Ứng dụng', icon: <span aria-hidden="true">A</span> },
  { label: 'Kho ứng dụng', href: '/manager/app-store', group: 'Ứng dụng', icon: <span aria-hidden="true">S</span> },
]

const appFrame = (name: string) => screen.getAllByTitle(name).find(element => element instanceof HTMLIFrameElement)

describe('WorkspaceShell & LockScreen (1:1 Core OS)', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    localStorage.clear()
    mockPush.mockReset()
    mockPathname = '/manager/dashboard'
    window.location.hash = ''
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true, writable: true })
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true, writable: true })
  })

  afterEach(() => {
    global.fetch = originalFetch
    jest.restoreAllMocks()
  })

  it('keeps OpenTea and Chat in separate windows and restores a minimized Chat without reloading it', () => {
    const items: NavItem[] = [
      ...sampleNavItems,
      { label: 'Lịch thu hái', href: '/manager/schedule', pack: 'tea-core', icon: null },
      { label: 'Chatbot', href: '/manager/chat', icon: null },
    ]
    render(<WorkspaceShell role="manager" userName="Window Test" navItems={items}>Dashboard</WorkspaceShell>)
    const dock = within(screen.getByRole('navigation', { name: 'Thanh ứng dụng Dock' }))
    const assistant = dock.getByRole('button', { name: 'Trợ lý OpenCoop' })
    const tea = dock.getByRole('button', { name: 'OpenTea' })
    fireEvent.click(tea)
    const teaFrame = appFrame('OpenTea')
    expect(teaFrame).toHaveAttribute('src', '/manager/schedule')
    fireEvent.click(assistant)
    const panel = () => screen.getByRole('region', { name: 'Trợ lý OpenCoop' })
    const chatFrame = within(panel()).getByTitle('Trợ lý OpenCoop')
    expect(chatFrame).toHaveAttribute('src', '/manager/chat')
    expect(appFrame('OpenTea')).toBe(teaFrame)
    expect(panel()).toHaveStyle({ width: '430px' })
    fireEvent.click(within(panel()).getByRole('button', { name: 'Thu nhỏ Trợ lý OpenCoop' }))
    expect(screen.queryByRole('region', { name: 'Trợ lý OpenCoop' })).toBeNull()
    fireEvent.click(assistant)
    expect(within(panel()).getByTitle('Trợ lý OpenCoop')).toBe(chatFrame)
    fireEvent.click(within(panel()).getByRole('button', { name: 'Đóng Trợ lý OpenCoop' }))
    expect(chatFrame).not.toBeInTheDocument()
    expect(appFrame('OpenTea')).toBe(teaFrame)
    expect(mockPush).not.toHaveBeenCalled()
  })

  it('opens and minimizes the assistant bubble on the current page when chat is available', () => {
    const items = [...sampleNavItems, { label: 'Chatbot', href: '/manager/chat', icon: null }]
    const workspace = (navItems: NavItem[]) => (
      <WorkspaceShell role="manager" userName="Manager" dashboardTitle="Bảng điều hành HTX" navItems={navItems}>Nội dung trang hiện tại</WorkspaceShell>
    )
    const view = render(workspace(items))
    const bubble = screen.getByRole('button', { name: 'Mở trợ lý OpenCoop' })
    expect(bubble).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(bubble)
    const panel = screen.getByRole('region', { name: 'Trợ lý OpenCoop' })
    expect(panel).toHaveFocus()
    expect(bubble).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Nội dung trang hiện tại')).toBeInTheDocument()
    expect(mockPush).not.toHaveBeenCalled()
    fireEvent.keyDown(panel, { key: 'Escape' })
    expect(bubble).toHaveAttribute('aria-expanded', 'false')
    expect(bubble).toHaveFocus()
    expect(panel).not.toBeVisible()
    fireEvent.click(bubble)
    expect(screen.getByRole('region', { name: 'Trợ lý OpenCoop' })).toBe(panel)
    view.rerender(workspace(sampleNavItems))
    expect(bubble).not.toBeInTheDocument()
  })

  it('spells the brand as OpenCoop DX-OS with a plain hyphen in the system bar', () => {
    render(<WorkspaceShell role="manager" userName="Brand Test" navItems={sampleNavItems}>Dashboard</WorkspaceShell>)
    const brand = document.querySelector('header span[class*="brandInline"]')
    expect(brand).toHaveTextContent(/^OpenCoop DX-OS$/)
  })

  it('keeps the theme toggle in the system bar, where phones reach it', () => {
    render(<WorkspaceShell role="manager" userName="Theme Test" navItems={sampleNavItems}>Dashboard</WorkspaceShell>)
    expect(screen.getByRole('button', { name: /^Giao diện:/ }).closest('header')).toHaveClass('systemBar')
  })

  it('starts at 80 percent and remembers the interface scale after remounting', () => {
    const workspace = (
      <WorkspaceShell role="manager" userName="Scale Test" userId="scale-user" navItems={sampleNavItems}>
        <div>Dashboard content</div>
      </WorkspaceShell>
    )
    const first = render(workspace)
    const shell = () => screen.getByTestId('workspace-shell')
    expect(shell().style.getPropertyValue('--ws-scale')).toBe('0.8')

    fireEvent.click(screen.getByRole('button', { name: 'Mở trung tâm điều khiển' }))
    const slider = screen.getByRole('slider', { name: 'Tỷ lệ giao diện' })
    expect(slider).toHaveValue('80')
    fireEvent.change(slider, { target: { value: '95' } })
    expect(shell().style.getPropertyValue('--ws-scale')).toBe('0.95')

    first.unmount()
    render(workspace)
    expect(shell().style.getPropertyValue('--ws-scale')).toBe('0.95')
  })

  it('opens the connected manager dashboard and restores it from the H-P-D-I shortcut', () => {
    render(
      <WorkspaceShell role="manager" userName="Manager" navItems={sampleNavItems} dashboardTitle="Bảng điều hành HTX">
        <h1>Số liệu điều hành</h1>
      </WorkspaceShell>,
    )
    const board = () => screen.getByRole('region', { name: 'Bảng điều hành HTX' })
    expect(within(board()).getByRole('heading', { name: 'Số liệu điều hành' })).toBeInTheDocument()
    fireEvent.click(within(board()).getByRole('button', { name: 'Thu nhỏ Bảng điều hành HTX' }))
    expect(screen.queryByRole('region', { name: 'Bảng điều hành HTX' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Mở bảng điều hành H-P-D-I' }))
    expect(board()).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Không gian làm việc' })).toBeInTheDocument()
  })

  it('keeps the current form mounted until the user closes its window', () => {
    render(
      <WorkspaceShell role="manager" userName="Form Test" navItems={sampleNavItems} dashboardTitle="Bảng điều hành HTX">
        <input aria-label="Bản nháp" />
      </WorkspaceShell>,
    )
    fireEvent.change(screen.getByRole('textbox', { name: 'Bản nháp' }), { target: { value: 'Nội dung chưa lưu' } })
    fireEvent.click(screen.getByRole('button', { name: 'Thu nhỏ Bảng điều hành HTX' }))
    expect(screen.queryByRole('textbox', { name: 'Bản nháp' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Mở bảng điều hành H-P-D-I' }))
    expect(screen.getByRole('textbox', { name: 'Bản nháp' })).toHaveValue('Nội dung chưa lưu')
  })

  it('separates notes even when two accounts share the same display name and role', () => {
    const shell = (userId: string) => (
      <WorkspaceShell role="manager" userId={userId} userName="Cùng tên" htxCode="TC" navItems={sampleNavItems}>
        <div>Nội dung</div>
      </WorkspaceShell>
    )
    const first = render(shell('account-a'))
    const note = () => screen.getByRole('textbox', { name: 'Nội dung ghi chú cá nhân' })
    fireEvent.change(note(), { target: { value: 'Ghi chú của A' } })
    first.unmount()
    const second = render(shell('account-b'))
    expect(note()).not.toHaveValue('Ghi chú của A')
    second.unmount()
    render(shell('account-a'))
    expect(note()).toHaveValue('Ghi chú của A')
  })

  it('keeps Workspace locked when another account replaces the session in this browser', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ user: { id: 'account-b', role: 'manager', htxCode: 'TC' } }),
    } as Response)
    window.location.hash = '#lock'
    render(
      <WorkspaceShell role="manager" userName="Cùng tên" userId="account-a" htxCode="TC" navItems={sampleNavItems}>
        <div>Nội dung</div>
      </WorkspaceShell>,
    )
    fireEvent.click(screen.getByTestId('lock-unlock-button'))
    expect(await screen.findByText(/Tài khoản, vai trò hoặc HTX đã thay đổi/)).toBeInTheDocument()
    expect(screen.getByTestId('lock-screen')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Mở lại Workspace' })).toHaveAttribute('href', '/')
  })

  it('launches OpenTea directly and keeps authorized functions in its context menu and Spotlight', () => {
    render(
      <WorkspaceShell role="manager" userName="Route Test" navItems={[
        ...sampleNavItems,
        { label: 'Lịch thu hái', href: '/manager/schedule', pack: 'tea-core', icon: null },
        { label: 'Lô hàng', href: '/manager/lots', pack: 'tea-core', icon: null },
        { label: 'Cho ăn', href: '/manager/apps/shrimp-farm/feedings', appName: 'Nuôi tôm', icon: null },
        { label: 'Kế toán khác', href: '/accountant/weighing', icon: null },
        { label: 'Mục ẩn', href: '/manager/hidden', icon: null, hidden: true },
      ]}>
        <div>Dashboard content</div>
      </WorkspaceShell>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Tất cả ứng dụng' }))
    const launcher = screen.getByTestId('launcher-dialog')
    expect(within(launcher).getByRole('button', { name: 'OpenTea' })).toBeInTheDocument()
    expect(within(launcher).queryByRole('link', { name: /Lịch thu hái|Ao nuôi/ })).not.toBeInTheDocument()
    expect(within(launcher).queryByText(/Kế toán khác|Mục ẩn/)).not.toBeInTheDocument()
    fireEvent.click(within(launcher).getByRole('button', { name: 'OpenTea' }))
    expect(appFrame('OpenTea')).toHaveAttribute('src', '/manager/schedule')
    expect(screen.queryByTestId('launcher-dialog')).not.toBeInTheDocument()
    const dock = within(screen.getByRole('navigation', { name: 'Thanh ứng dụng Dock' }))
    fireEvent.click(dock.getByRole('button', { name: 'OpenTea' }))
    expect(screen.getAllByRole('region', { name: 'OpenTea' })).toHaveLength(1)
    fireEvent.contextMenu(dock.getByRole('button', { name: 'OpenTea' }))
    fireEvent.click(within(screen.getByRole('menu', { name: 'Tùy chọn OpenTea' })).getByRole('menuitem', { name: 'Chức năng' }))
    const teaFunctions = screen.getByTestId('launcher-dialog')
    expect(within(teaFunctions).getByRole('link', { name: 'Lịch thu hái' })).toHaveAttribute('href', '/manager/schedule')
    expect(within(teaFunctions).queryByRole('link', { name: 'Ao nuôi' })).not.toBeInTheDocument()
    fireEvent.click(within(teaFunctions).getByRole('button', { name: 'Tất cả ứng dụng' }))
    const appGrid = screen.getByTestId('launcher-dialog')
    fireEvent.contextMenu(within(appGrid).getByRole('button', { name: 'Nuôi tôm' }))
    fireEvent.click(within(screen.getByRole('menu', { name: 'Tùy chọn Nuôi tôm' })).getByRole('menuitem', { name: 'Chức năng' }))
    const pluginFunctions = screen.getByTestId('launcher-dialog')
    expect(within(pluginFunctions).getByRole('link', { name: 'Ao nuôi' })).toHaveAttribute('href', '/manager/apps/shrimp-farm/ponds')
    fireEvent.click(within(pluginFunctions).getByRole('button', { name: 'Đóng danh sách ứng dụng' }))
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    const search = screen.getByRole('combobox', { name: 'Tìm ứng dụng hoặc thao tác' })
    fireEvent.change(search, { target: { value: 'ao nuoi' } })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(appFrame('Nuôi tôm')).toHaveAttribute('src', '/manager/apps/shrimp-farm/ponds')
  })

  describe('the open page in the launcher pages list', () => {
    const customBooksItems: NavItem[] = [
      { label: 'Sổ của HTX', href: '/manager/apps/custom-books', appName: 'Sổ tự tạo', icon: null },
      { label: 'Sổ giao nhận vật tư', href: '/manager/apps/custom-books/b/7', appName: 'Sổ tự tạo', icon: null },
    ]
    const currentLinks = (pathname: string) => {
      mockPathname = pathname
      render(<WorkspaceShell role="manager" userName="Current Test" navItems={customBooksItems}>Nội dung</WorkspaceShell>)
      fireEvent.click(screen.getByRole('button', { name: 'Tất cả ứng dụng' }))
      fireEvent.contextMenu(within(screen.getByTestId('launcher-dialog')).getByRole('button', { name: 'Sổ tự tạo' }))
      fireEvent.click(within(screen.getByRole('menu', { name: 'Tùy chọn Sổ tự tạo' })).getByRole('menuitem', { name: 'Chức năng' }))
      const pages = within(screen.getByTestId('launcher-dialog'))
      expect(pages.getByRole('link', { name: 'Sổ giao nhận vật tư' })).toBeInTheDocument()
      return pages.queryAllByRole('link').filter(link => link.getAttribute('aria-current') === 'page').map(link => link.textContent)
    }

    it('marks only the book entry on a book page, not the general entry of its app', () => {
      expect(currentLinks('/manager/apps/custom-books/b/7')).toEqual(['Sổ giao nhận vật tư'])
    })

    it('marks the general entry on the app page', () => {
      expect(currentLinks('/manager/apps/custom-books')).toEqual(['Sổ của HTX'])
    })

    it('marks no entry on a path outside the pages list', () => {
      expect(currentLinks('/manager/dashboard')).toEqual([])
    })
  })

  it('switches between authorized OpenTea screens and resets the route scroll', () => {
    mockPathname = '/manager/schedule'
    const items = [
      ...sampleNavItems,
      { label: 'Lịch thu hái', href: '/manager/schedule', pack: 'tea-core', icon: null },
      { label: 'Vùng trồng', href: '/manager/farm-zones', pack: 'tea-core', icon: null },
    ]
    const workspace = <WorkspaceShell role="manager" userName="Tea Test" navItems={items}>Nội dung OpenTea</WorkspaceShell>
    const rendered = render(workspace)
    const functions = within(screen.getByRole('navigation', { name: 'Chức năng OpenTea' }))
    expect(functions.getByRole('link', { name: 'Lịch thu hái', current: 'page' })).toHaveAttribute('href', '/manager/schedule')
    expect(functions.getByRole('link', { name: 'Vùng trồng' })).toHaveAttribute('href', '/manager/farm-zones')
    expect(functions.getAllByRole('link')).toHaveLength(2)
    const routeWindow = screen.getByRole('region', { name: 'Lịch thu hái' })
    const content = within(routeWindow).getByText('Nội dung OpenTea').closest('[data-workspace-route]')?.parentElement
    if (!content) throw new Error('Expected a scrollable window body')
    content.scrollTop = 250
    mockPathname = '/manager/farm-zones'
    rendered.rerender(<WorkspaceShell role="manager" userName="Tea Test" navItems={items}>Vùng trồng</WorkspaceShell>)
    expect(functions.getByRole('link', { name: 'Vùng trồng', current: 'page' })).toBeInTheDocument()
    expect(content.scrollTop).toBe(0)
  })

  it('keeps the role dashboard shortcut and lists only accessible OpenTea routes once', () => {
    mockPathname = '/officer/journal/entry'
    const items: NavItem[] = [
      { label: 'Tổng quan', href: '/officer/dashboard', icon: null },
      { label: 'Nhật ký', href: '/officer/journal', pack: 'tea-core', icon: null },
      { label: 'Lịch thu hái', href: '/officer/schedule', pack: 'tea-core', icon: null },
      { label: 'Mục ẩn', href: '/officer/hidden', pack: 'tea-core', icon: null, hidden: true },
      { label: 'Phiếu cân', href: '/manager/leaf-tickets', pack: 'tea-core', icon: null },
    ]
    render(<WorkspaceShell role="officer" userName="Officer Test" dashboardTitle="Bảng điều hành kỹ thuật" navItems={items}>Nhật ký</WorkspaceShell>)
    const tabs = within(screen.getByRole('navigation', { name: 'Chức năng OpenTea' }))
    expect(tabs.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual([
      '/officer/dashboard',
      '/officer/journal',
      '/officer/schedule',
    ])
    expect(tabs.getByRole('link', { name: 'Nhật ký', current: 'page' })).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Bảng điều hành kỹ thuật' })).not.toBeInTheDocument()
  })

  it('pins an installed application by account and cooperative and removes it after unpinning', () => {
    const workspace = (userId: string, htxCode = 'TC') => (
      <WorkspaceShell role="manager" userName="An" userId={userId} htxCode={htxCode} navItems={sampleNavItems}>
        <div>Nội dung chính</div>
      </WorkspaceShell>
    )
    const dock = () => within(screen.getByRole('navigation', { name: 'Thanh ứng dụng Dock' }))
    const openLauncher = () => {
      fireEvent.click(dock().getByRole('button', { name: 'Tất cả ứng dụng' }))
      return within(screen.getByTestId('launcher-dialog'))
    }
    const mounted = render(workspace('account-one'))
    expect(dock().queryByRole('button', { name: 'Nuôi tôm' })).toBeNull()
    const launcher = openLauncher()
    expect(launcher.queryByRole('button', { name: /Ghim Nuôi tôm/ })).toBeNull()
    fireEvent.contextMenu(launcher.getByRole('button', { name: 'Nuôi tôm' }))
    fireEvent.click(within(screen.getByRole('menu', { name: 'Tùy chọn Nuôi tôm' })).getByRole('menuitem', { name: 'Ghim vào Dock' }))
    expect(dock().getByRole('button', { name: 'Nuôi tôm' })).toBeInTheDocument()
    mounted.rerender(workspace('account-two'))
    expect(dock().queryByRole('button', { name: 'Nuôi tôm' })).toBeNull()
    mounted.rerender(workspace('account-one', 'LB'))
    expect(dock().queryByRole('button', { name: 'Nuôi tôm' })).toBeNull()
    mounted.unmount()
    render(workspace('account-one'))
    fireEvent.click(dock().getByRole('button', { name: 'Nuôi tôm' }))
    expect(appFrame('Nuôi tôm')).toHaveAttribute('src', '/manager/apps/shrimp-farm/ponds')
    fireEvent.contextMenu(dock().getByRole('button', { name: 'Nuôi tôm' }))
    fireEvent.click(within(screen.getByRole('menu', { name: 'Tùy chọn Nuôi tôm' })).getByRole('menuitem', { name: 'Bỏ ghim khỏi Dock' }))
    expect(dock().getByRole('button', { name: 'Nuôi tôm' })).toBeInTheDocument()
    fireEvent.contextMenu(dock().getByRole('button', { name: 'Nuôi tôm' }))
    const options = within(screen.getByRole('menu', { name: 'Tùy chọn Nuôi tôm' }))
    expect(options.getByRole('menuitem', { name: 'Ghim vào Dock' })).toBeInTheDocument()
    fireEvent.click(options.getByRole('menuitem', { name: 'Đóng cửa sổ' }))
    expect(dock().queryByRole('button', { name: 'Nuôi tôm' })).toBeNull()
  })

  it('opens app options with the keyboard and closes an open window from the Dock menu', async () => {
    mockPathname = '/manager/chat'
    const items = [...sampleNavItems, { label: 'Chatbot', href: '/manager/chat', icon: <span /> }]
    render(<WorkspaceShell role="manager" userName="Menu Test" navItems={items}>Chat content</WorkspaceShell>)
    const dock = within(screen.getByRole('navigation', { name: 'Thanh ứng dụng Dock' }))
    const assistant = dock.getByRole('button', { name: 'Trợ lý OpenCoop' })
    assistant.focus()
    fireEvent.keyDown(assistant, { key: 'F10', shiftKey: true })
    const menu = within(screen.getByRole('menu', { name: 'Tùy chọn Trợ lý OpenCoop' }))
    const show = menu.getByRole('menuitem', { name: 'Hiện cửa sổ' })
    expect(show).toHaveFocus()
    fireEvent.keyDown(show, { key: 'ArrowUp' })
    const close = menu.getByRole('menuitem', { name: 'Đóng cửa sổ' })
    expect(close).toHaveFocus()
    fireEvent.keyDown(close, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    await waitFor(() => expect(assistant).toHaveFocus())
    fireEvent.contextMenu(assistant)
    fireEvent.click(within(screen.getByRole('menu', { name: 'Tùy chọn Trợ lý OpenCoop' })).getByRole('menuitem', { name: 'Đóng cửa sổ' }))
    expect(screen.queryByRole('region', { name: 'Trợ lý OpenCoop' })).toBeNull()
    expect(dock.getByRole('button', { name: 'Trợ lý OpenCoop' })).toBeInTheDocument()
  })

  it('opens home and quick notes side-by-side on dashboard without legacy plugin copy', () => {
    render(
      <WorkspaceShell
        role="manager"
        roles={['manager', 'farmer']}
        userName="Nguyễn Minh Hải"
        navItems={sampleNavItems}
        htxName="HTX Nuôi Tôm Sóc Trăng"
      >
        <div>Legacy plugin dashboard content should stay hidden on core home</div>
      </WorkspaceShell>,
    )

    const shell = screen.getByTestId('workspace-shell')
    expect(shell).toHaveTextContent('OpenCoop')
    expect(shell).toHaveTextContent('HTX Nuôi Tôm Sóc Trăng')
    expect(screen.getByRole('region', { name: 'Không gian làm việc' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Ghi chú nhanh' })).toBeInTheDocument()
    expect(screen.queryByText('Legacy plugin dashboard content should stay hidden on core home')).not.toBeInTheDocument()
  })

  it('opens core OS apps from Dock and Launcher and persists Agent AI proposal decisions', () => {
    render(
      <WorkspaceShell role="manager" userName="An" navItems={[]} htxName="HTX Mẫu" demo={true}>
        <div>Nội dung phụ</div>
      </WorkspaceShell>,
    )

    const dock = screen.getByRole('navigation', { name: 'Thanh ứng dụng Dock' })

    fireEvent.click(within(dock).getByRole('button', { name: /^Tài liệu/ }))
    expect(screen.getByRole('region', { name: 'Tài liệu' })).toBeInTheDocument()

    fireEvent.click(within(dock).getByRole('button', { name: 'Tất cả ứng dụng' }))
    const launcher = screen.getByTestId('launcher-dialog')
    fireEvent.click(within(launcher).getByRole('button', { name: 'Thành viên' }))
    expect(screen.getByRole('region', { name: 'Thành viên' })).toBeInTheDocument()

    fireEvent.click(within(dock).getByRole('button', { name: /^Xưởng AI/ }))
    expect(screen.getByRole('region', { name: 'Xưởng AI' })).toBeInTheDocument()
    expect(screen.getByText('2 chờ xem xét')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Đồng ý mẫu' }))
    expect(screen.getByText('1 chờ xem xét')).toBeInTheDocument()

    fireEvent.click(within(dock).getByRole('button', { name: /^Kho ứng dụng/ }))
    expect(screen.getByRole('region', { name: 'Kho ứng dụng' })).toBeInTheDocument()
  })

  it('persists local quick notes per workspace and reports blocked storage honestly', () => {
    const { unmount } = render(
      <WorkspaceShell role="manager" userName="An" userId="notes-user" navItems={sampleNavItems} htxName="HTX Mẫu">
        <div>Nội dung chính</div>
      </WorkspaceShell>,
    )

    const textarea = screen.getByLabelText('Nội dung ghi chú cá nhân') as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: 'Rà soát lịch sinh hoạt tuần 49' } })
    expect(screen.getByText('Tự lưu trên trình duyệt này')).toBeInTheDocument()
    unmount()

    render(
      <WorkspaceShell role="manager" userName="An" userId="notes-user" navItems={sampleNavItems} htxName="HTX Mẫu">
        <div>Nội dung chính</div>
      </WorkspaceShell>,
    )
    expect((screen.getByLabelText('Nội dung ghi chú cá nhân') as HTMLTextAreaElement).value).toBe(
      'Rà soát lịch sinh hoạt tuần 49',
    )

    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    fireEvent.change(screen.getByLabelText('Nội dung ghi chú cá nhân'), {
      target: { value: 'Bản nháp tạm trong phiên' },
    })
    expect(screen.getByText('Đã giữ trong phiên này · Trình duyệt chặn lưu')).toBeInTheDocument()
  })

  it('isolates visible windows by workspace switch (Không gian chung / Tập trung)', () => {
    render(
      <WorkspaceShell role="manager" userName="An" navItems={sampleNavItems} htxName="HTX Mẫu">
        <div>Nội dung chính</div>
      </WorkspaceShell>,
    )

    expect(screen.queryByTestId('empty-desktop')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Tập trung' }))
    expect(screen.getByTestId('empty-desktop')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Không gian chung' }))
    expect(screen.queryByTestId('empty-desktop')).not.toBeInTheDocument()
  })

  it('supports Ctrl+K diacritic-insensitive spotlight search and keyboard execution', () => {
    render(
      <WorkspaceShell role="manager" userName="An" navItems={sampleNavItems} htxName="HTX Mẫu">
        <div>Nội dung chính</div>
      </WorkspaceShell>,
    )

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    const input = screen.getByRole('combobox', { name: 'Tìm ứng dụng hoặc thao tác' })
    fireEvent.change(input, { target: { value: 'kho ung dung' } })

    const option = screen.getByRole('option', { name: /Kho ứng dụng/ })
    expect(option).toBeInTheDocument()
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(appFrame('Kho ứng dụng')).toHaveAttribute('src', '/manager/app-store')
  })

  it('opens the "Tổng quan" window from the spotlight row on a page that is not the dashboard', () => {
    mockPathname = '/manager/schedule'
    render(
      <WorkspaceShell role="manager" userName="An" navItems={sampleNavItems} dashboardTitle="Bảng điều hành" htxName="HTX Mẫu">
        <div>Nội dung lịch</div>
      </WorkspaceShell>,
    )

    // The phone has no dashboard shortcut at 390 px: this spotlight row is the way to it. It is the same route handler the launcher links use.
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    const input = screen.getByRole('combobox', { name: 'Tìm ứng dụng hoặc thao tác' })
    fireEvent.change(input, { target: { value: 'tong quan' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.getByRole('region', { name: 'Tổng quan' })).toBeInTheDocument()
    expect(screen.queryByTestId('spotlight-dialog')).not.toBeInTheDocument()
  })

  it('opens lock screen, blocks Escape/Ctrl+K, and verifies /api/auth/session before unlocking', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ user: { id: 'u1', name: 'An' } }),
    } as Response)
    global.fetch = fetchMock as unknown as typeof fetch

    render(
      <WorkspaceShell role="manager" userName="Trần Văn An" navItems={sampleNavItems} htxName="HTX Mẫu">
        <div>Nội dung đang mở</div>
      </WorkspaceShell>,
    )

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    fireEvent.change(screen.getByRole('combobox', { name: 'Tìm ứng dụng hoặc thao tác' }), {
      target: { value: 'khoa man hinh' },
    })
    fireEvent.click(screen.getByRole('option', { name: /Khóa màn hình/ }))

    expect(screen.getByTestId('lock-screen')).toBeInTheDocument()
    expect(screen.getByText('Chào anh, An.')).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    expect(screen.getByTestId('lock-screen')).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()

    fireEvent.click(screen.getByTestId('lock-unlock-button'))
    await waitFor(() => expect(screen.queryByTestId('lock-screen')).not.toBeInTheDocument())
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/session', {
      cache: 'no-store',
      credentials: 'same-origin',
    })
  })

  it('keeps lock screen closed to workspace on session verification error', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('network')) as unknown as typeof fetch
    window.location.hash = '#lock'

    render(
      <WorkspaceShell role="manager" userName="An" navItems={sampleNavItems} htxName="HTX Mẫu">
        <div>Nội dung đang mở</div>
      </WorkspaceShell>,
    )

    expect(screen.getByTestId('lock-screen')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('lock-unlock-button'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Không kiểm tra được phiên làm việc')
    expect(screen.getByTestId('lock-screen')).toBeInTheDocument()
  })

  it('renders sub-route content in a route window when navigating off dashboard', () => {
    mockPathname = '/manager/apps/shrimp-farm/ponds'
    render(
      <WorkspaceShell role="manager" userName="An" navItems={sampleNavItems} htxName="HTX Mẫu">
        <div>Trang ao nuôi chi tiết</div>
      </WorkspaceShell>,
    )

    expect(screen.getByRole('region', { name: 'Ao nuôi' })).toBeInTheDocument()
    expect(screen.getByText('Trang ao nuôi chi tiết')).toBeInTheDocument()
  })

  it('keeps platform_admin on the admin shell outside WorkspaceShell', () => {
    render(
      <AppShell role="platform_admin" userName="Quản trị" navItems={[]}>
        <div>Bảng điều khiển nền tảng</div>
      </AppShell>,
    )

    expect(screen.getByText('Bảng điều khiển nền tảng')).toBeInTheDocument()
    expect(screen.queryByTestId('workspace-shell')).not.toBeInTheDocument()
  })

  it('shows a neutral label, never a sample cooperative name, for a whitespace-only HTX name', () => {
    const { unmount } = render(
      <WorkspaceShell role="manager" userName="An" navItems={sampleNavItems} htxName="   ">
        <div>Nội dung</div>
      </WorkspaceShell>,
    )
    expect(screen.getAllByText('Chưa cập nhật').length).toBeGreaterThan(0)
    expect(screen.queryAllByText(/HTX Tân Cương/)).toHaveLength(0)
    unmount()
  })

  it('lock screen shows the neutral label, never a sample cooperative name, for a whitespace-only HTX name', () => {
    render(
      <LockScreen
        open
        userName="An"
        role="manager"
        roleLabel="Quản lý"
        htxName="   "
        palette="graphite"
        theme="light"
        wallpaper="canopy"
        reducedMotion={false}
        onPaletteChange={jest.fn()}
        onThemeChange={jest.fn()}
        onUnlock={jest.fn()}
      />,
    )
    expect(screen.getByText(/Chưa cập nhật · Quản lý/)).toBeInTheDocument()
    expect(screen.queryByText(/HTX Tân Cương/)).toBeNull()
  })
})
