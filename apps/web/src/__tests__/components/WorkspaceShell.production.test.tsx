// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { readFileSync } from 'fs'
import { join } from 'path'
import { fireEvent, render, screen, within } from '@testing-library/react'
import * as loginPage from '@/app/(auth)/login/page'
import { WorkspaceShell } from '@/components/layout/WorkspaceShell/WorkspaceShell'
import { prefsStorageKey } from '@/components/layout/WorkspaceShell/workspace-prefs'
import { toNavItems } from '@/lib/navigation/nav-items'
import { menuFor, type Role } from '@/lib/navigation/role-menus'

// Each case enters through a path a real user has (WP01-04, "Bảng E"): home tiles (E1),
// Spotlight (E3), a restored browser state (E4), or the page itself. A session without userId keeps
// nothing, in memory or in storage, so such a case starts clean; the cases that restore or compare
// state set a userId of their own.

let mockPathname = '/manager/dashboard'

jest.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  signIn: jest.fn(),
}))

jest.mock('@/components/ui', () => ({
  ...jest.requireActual('@/components/ui'),
  NotificationBell: ({ role }: { role: string }) => <div data-testid={`bell-${role}`} />,
}))

jest.mock('@/components/layout/RoleSwitcher', () => ({
  RoleSwitcher: () => null,
}))

jest.mock('@/app/actions/signout-action', () => ({
  signOutAction: jest.fn(),
}))

const HTX = 'HTX Mẫu'

const navFor = (role: Role, withNotificationsRoute = true) =>
  toNavItems(menuFor(role, ['tea-core'])).filter(
    (item) => withNotificationsRoute || item.href !== `/${role}/notifications`,
  )

const homeRegion = () => screen.getByRole('region', { name: 'Không gian làm việc' })

// Sample windows are identified by the shell's data-window-id, not by their label.
const windowById = (id: string) => document.querySelector(`[data-window-id="${id}"]`)

// The one prefs key the shell itself wrote for the account rendered before; seeds overwrite that key.
const shellPrefsKey = () => {
  const keys = Object.keys(localStorage).filter((key) => key.startsWith(prefsStorageKey('')))
  expect(keys).toHaveLength(1)
  return keys[0]
}

// Clicks every home launch tile by index, querying the tiles again before each click so a re-render cannot leave a stale node.
// Selects the tiles only: the window's own minimize/maximize/close buttons sit inside the same region.
const homeTileCount = () => homeRegion().querySelectorAll('button.appLaunchTile').length
const openEveryHomeTile = () => {
  const count = homeTileCount()
  expect(count).toBeGreaterThan(0)
  for (let index = 0; index < count; index += 1) {
    fireEvent.click(homeRegion().querySelectorAll('button.appLaunchTile')[index])
  }
  return count
}

// Renders the real login page with the flag env set, restoring the env afterwards.
const renderLoginPage = (flag: string, deployment: string) => {
  const saved = { flag: process.env.DXOS_WORKSPACE_DEMO, deployment: process.env.DXOS_DEPLOYMENT }
  process.env.DXOS_WORKSPACE_DEMO = flag
  process.env.DXOS_DEPLOYMENT = deployment
  try {
    return render(<loginPage.default />)
  } finally {
    if (saved.flag === undefined) delete process.env.DXOS_WORKSPACE_DEMO
    else process.env.DXOS_WORKSPACE_DEMO = saved.flag
    if (saved.deployment === undefined) delete process.env.DXOS_DEPLOYMENT
    else process.env.DXOS_DEPLOYMENT = saved.deployment
  }
}

const openSpotlight = (query: string) => {
  fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
  const input = screen.getByRole('combobox', { name: 'Tìm ứng dụng hoặc thao tác' })
  fireEvent.change(input, { target: { value: query } })
  fireEvent.keyDown(input, { key: 'Enter' })
}

describe('WorkspaceShell in production mode', () => {
  beforeEach(() => {
    localStorage.clear()
    mockPathname = '/manager/dashboard'
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true, writable: true })
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true, writable: true })
  })

  it('home tile Tài liệu opens the real route, never the sample window', () => {
    render(
      <WorkspaceShell role="manager" userName="Ca Tài Liệu" navItems={navFor('manager')} htxName={HTX}>
        <p>Trang</p>
      </WorkspaceShell>,
    )

    fireEvent.click(within(homeRegion()).getByRole('button', { name: /^Tài liệu/ }))

    expect(document.querySelector('iframe[src="/manager/documents"]')).not.toBeNull()
    expect(windowById('files')).toBeNull()
    expect(screen.queryByText('Kế hoạch hoạt động tuần')).toBeNull()
  })

  it('Spotlight offers no "Bản mẫu" entries', () => {
    mockPathname = '/accountant/dashboard'
    render(
      <WorkspaceShell role="accountant" userName="Ca Spotlight" navItems={navFor('accountant')} htxName={HTX}>
        <p>Trang</p>
      </WorkspaceShell>,
    )

    // Type only: Enter would run the first option and close the list this case reads.
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    const input = screen.getByRole('combobox', { name: 'Tìm ứng dụng hoặc thao tác' })
    for (const query of ['', 'tai lieu', 'thanh vien', 'xuong ai', 'kho ung dung']) {
      fireEvent.change(input, { target: { value: query } })
      const sampleOptions = screen.queryAllByRole('option').filter((option) => option.textContent?.includes('Bản mẫu'))
      expect(sampleOptions).toHaveLength(0)
    }
  })

  it('farmer home has no Thành viên tile', () => {
    mockPathname = '/farmer/dashboard'
    render(
      <WorkspaceShell role="farmer" userName="Ca Thành Viên" navItems={navFor('farmer')} htxName={HTX}>
        <p>Trang</p>
      </WorkspaceShell>,
    )

    expect(within(homeRegion()).queryByRole('button', { name: /^Thành viên/ })).toBeNull()
    openEveryHomeTile()
    expect(windowById('members')).toBeNull()
    expect(screen.queryByText('Nguyễn Minh Hà')).toBeNull()
  })

  it('restored members window is dropped', () => {
    mockPathname = '/officer/dashboard'
    const first = render(
      <WorkspaceShell role="officer" userName="Ca Khôi Phục" userId="user-restore" navItems={navFor('officer')} htxName={HTX}>
        <p>Trang</p>
      </WorkspaceShell>,
    )
    const key = shellPrefsKey()
    first.unmount()
    localStorage.setItem(
      key,
      JSON.stringify({
        windows: [{ id: 'members', title: 'Thành viên', workspace: 'general', rect: { x: 40, y: 40, w: 640, h: 420 }, minimized: false, maximized: false, z: 11 }],
      }),
    )
    render(
      <WorkspaceShell role="officer" userName="Ca Khôi Phục" userId="user-restore" navItems={navFor('officer')} htxName={HTX}>
        <p>Trang</p>
      </WorkspaceShell>,
    )

    expect(windowById('members')).toBeNull()
  })

  it('no sample approve action reachable', () => {
    mockPathname = '/farmer/dashboard'
    render(
      <WorkspaceShell role="farmer" userName="Ca Duyệt" navItems={navFor('farmer')} htxName={HTX}>
        <p>Trang</p>
      </WorkspaceShell>,
    )

    expect(within(homeRegion()).queryByRole('button', { name: /^Xưởng AI/ })).toBeNull()
    openEveryHomeTile()
    expect(windowById('agent')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Đồng ý mẫu' })).toBeNull()
    expect(screen.queryByText(/trong bản mẫu/)).toBeNull()
  })

  it('no sample install button reachable', () => {
    mockPathname = '/accountant/dashboard'
    render(
      <WorkspaceShell role="accountant" userName="Ca Cài Thử" navItems={navFor('accountant')} htxName={HTX}>
        <p>Trang</p>
      </WorkspaceShell>,
    )

    openSpotlight('kho ung dung')

    expect(windowById('store')).toBeNull()
    expect(screen.queryAllByRole('button', { name: 'Cài thử' })).toHaveLength(0)
  })

  it('home shows no fake recent rows', () => {
    mockPathname = '/farmer/dashboard'
    render(
      <WorkspaceShell role="farmer" userName="Ca Hàng Gần Đây" navItems={navFor('farmer')} htxName={HTX}>
        <p>Trang</p>
      </WorkspaceShell>,
    )

    const home = homeRegion()
    expect(within(home).queryByText('Vừa cập nhật')).toBeNull()
    expect(within(home).queryByText('Kế hoạch hoạt động tuần')).toBeNull()
    expect(within(home).queryByText('Mọi đề xuất đã được xem')).toBeNull()
  })

  it('new note starts empty', () => {
    mockPathname = '/officer/dashboard'
    render(
      <WorkspaceShell role="officer" userName="Ca Ghi Chú" navItems={navFor('officer')} htxName={HTX}>
        <p>Trang</p>
      </WorkspaceShell>,
    )

    expect(screen.getByLabelText('Nội dung ghi chú cá nhân')).toHaveValue('')
  })

  it('home tiles show the open items from the menu badges', () => {
    const withBadge = navFor('manager').map((item) => (item.href === '/manager/ai' ? { ...item, badge: 3 } : item))
    render(
      <WorkspaceShell role="manager" userName="Ca Huy Hiệu" navItems={withBadge} htxName={HTX}>
        <p>Trang</p>
      </WorkspaceShell>,
    )
    expect(within(homeRegion()).getByLabelText('3 việc cần xử lý')).toHaveTextContent('3')
    expect(screen.queryByText('Chưa có việc cần xử lý')).toBeNull()
  })

  it('a badge only on the tasks route shows its count on the home window, with no empty state', () => {
    const withTasks = navFor('manager').map((item) => (item.href === '/manager/tasks' ? { ...item, badge: 2 } : item))
    render(
      <WorkspaceShell role="manager" userName="Ca Việc Của Tôi" navItems={withTasks} htxName={HTX}>
        <p>Trang</p>
      </WorkspaceShell>,
    )
    expect(within(homeRegion()).getByRole('button', { name: /Việc của tôi/ })).toHaveTextContent('2')
    expect(screen.queryByText('Chưa có việc cần xử lý')).toBeNull()
  })

  it('a badge only on the farmer notifications route shows its count on the home window, with no empty state', () => {
    const withUnread = navFor('farmer').map((item) => (item.href === '/farmer/notifications' ? { ...item, badge: 5 } : item))
    render(
      <WorkspaceShell role="farmer" userName="Ca Thông Báo" navItems={withUnread} htxName={HTX}>
        <p>Trang</p>
      </WorkspaceShell>,
    )
    expect(within(homeRegion()).getByRole('button', { name: /Thông báo/ })).toHaveTextContent('5')
    expect(screen.queryByText('Chưa có việc cần xử lý')).toBeNull()
  })

  it('all badges at zero show the empty state', () => {
    const allZero = navFor('manager').map((item) => ({ ...item, badge: 0 }))
    render(
      <WorkspaceShell role="manager" userName="Ca Không Việc" navItems={allZero} htxName={HTX}>
        <p>Trang</p>
      </WorkspaceShell>,
    )
    expect(screen.getByText('Chưa có việc cần xử lý')).toBeInTheDocument()
    expect(within(homeRegion()).queryByRole('button', { name: /Việc của tôi/ })).toBeNull()
  })

  it('no badge source at all (a layout that passes no counts) shows no empty-state sentence', () => {
    render(
      <WorkspaceShell role="accountant" userName="Ca Kế Toán" navItems={navFor('accountant')} htxName={HTX}>
        <p>Trang</p>
      </WorkspaceShell>,
    )
    expect(screen.queryByText('Chưa có việc cần xử lý')).toBeNull()
  })

  it('shows the prototype footer label only with the demo on', () => {
    const { unmount } = render(
      <WorkspaceShell role="manager" userName="Ca Nhãn Chân Trang" navItems={navFor('manager')} htxName={HTX}>
        <p>Trang</p>
      </WorkspaceShell>,
    )
    expect(screen.queryByText('Bản thiết kế tương tác')).toBeNull()
    unmount()

    render(
      <WorkspaceShell role="manager" userName="Ca Nhãn Chân Trang" navItems={navFor('manager')} htxName={HTX} demo={true}>
        <p>Trang</p>
      </WorkspaceShell>,
    )
    expect(screen.getByText('Bản thiết kế tương tác')).toBeInTheDocument()
  })

  it('no "Dữ liệu minh họa" footer', () => {
    render(
      <WorkspaceShell role="manager" userName="Ca Chân Trang" navItems={navFor('manager')} htxName={HTX}>
        <p>Trang</p>
      </WorkspaceShell>,
    )

    fireEvent.click(within(homeRegion()).getByRole('button', { name: /^Tài liệu/ }))

    expect(windowById('files')).toBeNull()
    expect(screen.queryAllByText('Dữ liệu minh họa')).toHaveLength(0)
  })

  it('login page is dynamic and hides demo accounts when the flag is on in production', () => {
    expect(loginPage.dynamic).toBe('force-dynamic')

    renderLoginPage('1', 'production')
    expect(document.querySelector('[data-testid^="demo-login-"]')).toBeNull()
    expect(screen.queryByText('Chế độ trình diễn: dữ liệu mẫu')).toBeNull()

    const source = readFileSync(
      join(__dirname, '..', '..', 'app', '(auth)', 'login', '_components', 'login-form.tsx'),
      'utf8',
    )
    // Built from parts so this file does not contain the label the password guard scans for.
    expect(source).not.toContain(['Mật khẩu', ':'].join(''))
  })

  it('separates preferences of two accounts with the same display name', () => {
    const clockSwitch = () => screen.getByRole('switch', { name: 'Đồng hồ desktop' })
    const openControlCenter = () => fireEvent.click(screen.getByRole('button', { name: 'Mở trung tâm điều khiển' }))

    const first = render(
      <WorkspaceShell role="manager" userName="Trùng Tên" userId="user-a" navItems={navFor('manager')} htxName={HTX}>
        <p>Trang</p>
      </WorkspaceShell>,
    )
    openControlCenter()
    fireEvent.click(clockSwitch())
    expect(clockSwitch()).toHaveAttribute('aria-checked', 'false')
    first.unmount()

    render(
      <WorkspaceShell role="manager" userName="Trùng Tên" userId="user-b" navItems={navFor('manager')} htxName={HTX}>
        <p>Trang</p>
      </WorkspaceShell>,
    )
    openControlCenter()
    expect(clockSwitch()).toHaveAttribute('aria-checked', 'true')
  })

  it('ignores demo fields stored by an older build', () => {
    const first = render(
      <WorkspaceShell role="manager" userName="Ca Bản Cũ" userId="user-old" navItems={navFor('manager')} htxName={HTX}>
        <p>Trang</p>
      </WorkspaceShell>,
    )
    const key = shellPrefsKey()
    first.unmount()
    localStorage.setItem(
      key,
      JSON.stringify({
        windows: [{ id: 'agent', title: 'Xưởng AI', workspace: 'general', rect: { x: 60, y: 60, w: 720, h: 460 }, minimized: false, maximized: false, z: 11 }],
        installedDemos: ['store-tom'],
        decisions: { p1: 'accept' },
        readAll: true,
      }),
    )
    render(
      <WorkspaceShell role="manager" userName="Ca Bản Cũ" userId="user-old" navItems={navFor('manager')} htxName={HTX}>
        <p>Trang</p>
      </WorkspaceShell>,
    )

    expect(windowById('agent')).toBeNull()
    // The shell saves after mount; the saved state must not carry the old demo fields.
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null') as Record<string, unknown> | null
    expect(saved).not.toBeNull()
    expect(saved).not.toHaveProperty('installedDemos')
    expect(saved).not.toHaveProperty('readAll')
    expect(saved).not.toHaveProperty('decisions')
  })

  it('demo=true keeps every sample screen', () => {
    render(
      <WorkspaceShell role="manager" userName="Ca Giữ Mẫu" navItems={navFor('manager')} htxName={HTX} demo={true}>
        <p>Trang</p>
      </WorkspaceShell>,
    )

    fireEvent.click(within(homeRegion()).getByRole('button', { name: /^Tài liệu/ }))
    expect(screen.getByRole('region', { name: 'Tài liệu' })).toBeInTheDocument()
    fireEvent.click(within(homeRegion()).getByRole('button', { name: /^Thành viên/ }))
    expect(screen.getByRole('region', { name: 'Thành viên' })).toBeInTheDocument()
    fireEvent.click(within(homeRegion()).getByRole('button', { name: /^Xưởng AI/ }))
    expect(screen.getByRole('region', { name: 'Xưởng AI' })).toBeInTheDocument()
    fireEvent.click(within(homeRegion()).getByRole('button', { name: /^Kho ứng dụng/ }))
    expect(screen.getAllByRole('button', { name: 'Cài thử' }).length).toBeGreaterThan(0)
  })

  it('no fake bell without notifications route', () => {
    const view = render(
      <WorkspaceShell role="manager" userName="Ca Chuông" navItems={navFor('manager')} htxName={HTX}>
        <p>Trang</p>
      </WorkspaceShell>,
    )
    // The real bell appears only when the notifications route exists (control case).
    expect(screen.getByTestId('bell-manager')).toBeInTheDocument()
    view.unmount()

    render(
      <WorkspaceShell role="manager" userName="Ca Chuông" navItems={navFor('manager', false)} htxName={HTX}>
        <p>Trang</p>
      </WorkspaceShell>,
    )
    expect(screen.queryByTestId('bell-manager')).toBeNull()
    expect(screen.queryByLabelText(/^Thông báo: /)).toBeNull()
  })
})
