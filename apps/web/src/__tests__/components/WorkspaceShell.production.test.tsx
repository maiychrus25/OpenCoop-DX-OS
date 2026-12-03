// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { readFileSync } from 'fs'
import { join } from 'path'
import { fireEvent, render, screen, within } from '@testing-library/react'
import * as loginPage from '@/app/(auth)/login/page'
import { LoginForm } from '@/app/(auth)/login/_components/login-form'
import { WorkspaceShell } from '@/components/layout/WorkspaceShell/WorkspaceShell'
import { buildStorageNamespace } from '@/components/layout/WorkspaceShell/workspace-prefs'
import { toNavItems } from '@/lib/navigation/nav-items'
import { menuFor, type Role } from '@/lib/navigation/role-menus'

// Each case enters through a path a real user has (WP01-04, "Bảng E"): home tiles (E1),
// Spotlight (E3), a restored browser state (E4), or the page itself. Display names are unique per
// case because the shell keeps an in-memory copy of preferences per namespace.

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

const prefsKey = (role: string, userName: string, htxName = HTX) =>
  `opencoop-ws-v2:${buildStorageNamespace(role, userName, htxName)}`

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
    expect(screen.queryByRole('region', { name: 'Tài liệu' })).toBeNull()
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
    fireEvent.change(screen.getByRole('combobox', { name: 'Tìm ứng dụng hoặc thao tác' }), { target: { value: 'tai lieu' } })

    const sampleOptions = screen.queryAllByRole('option').filter((option) => option.textContent?.includes('Bản mẫu'))
    expect(sampleOptions).toHaveLength(0)
  })

  it('farmer home has no Thành viên tile', () => {
    mockPathname = '/farmer/dashboard'
    render(
      <WorkspaceShell role="farmer" userName="Ca Thành Viên" navItems={navFor('farmer')} htxName={HTX}>
        <p>Trang</p>
      </WorkspaceShell>,
    )

    expect(within(homeRegion()).queryByRole('button', { name: /^Thành viên/ })).toBeNull()
    expect(screen.queryByText('Nguyễn Minh Hà')).toBeNull()
  })

  it('restored members window is dropped', () => {
    mockPathname = '/officer/dashboard'
    localStorage.setItem(
      prefsKey('officer', 'Ca Khôi Phục'),
      JSON.stringify({
        windows: [{ id: 'members', title: 'Thành viên', workspace: 'general', rect: { x: 40, y: 40, w: 640, h: 420 }, minimized: false, maximized: false, z: 11 }],
      }),
    )
    render(
      <WorkspaceShell role="officer" userName="Ca Khôi Phục" navItems={navFor('officer')} htxName={HTX}>
        <p>Trang</p>
      </WorkspaceShell>,
    )

    expect(screen.queryByRole('region', { name: 'Thành viên' })).toBeNull()
  })

  it('no sample approve action reachable', () => {
    mockPathname = '/farmer/dashboard'
    render(
      <WorkspaceShell role="farmer" userName="Ca Duyệt" navItems={navFor('farmer')} htxName={HTX}>
        <p>Trang</p>
      </WorkspaceShell>,
    )

    expect(within(homeRegion()).queryByRole('button', { name: /^Xưởng AI/ })).toBeNull()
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

    expect(screen.queryAllByRole('button', { name: 'Cài thử' })).toHaveLength(0)
    expect(localStorage.getItem(prefsKey('accountant', 'Ca Cài Thử')) ?? '').not.toContain('"installedDemos":["')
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

  it('no "Dữ liệu minh họa" footer', () => {
    render(
      <WorkspaceShell role="manager" userName="Ca Chân Trang" navItems={navFor('manager')} htxName={HTX}>
        <p>Trang</p>
      </WorkspaceShell>,
    )

    fireEvent.click(within(homeRegion()).getByRole('button', { name: /^Tài liệu/ }))

    expect(screen.queryAllByText('Dữ liệu minh họa')).toHaveLength(0)
  })

  it('login page is dynamic and hides demo accounts when the flag is off', () => {
    // The page exports `dynamic` only after the flag lands; the cast keeps this file compiling before then.
    expect((loginPage as Record<string, unknown>).dynamic).toBe('force-dynamic')

    render(<LoginForm />)
    expect(document.querySelector('[data-testid^="demo-login-"]')).toBeNull()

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
    localStorage.setItem(
      prefsKey('manager', 'Ca Bản Cũ'),
      JSON.stringify({
        windows: [{ id: 'agent', title: 'Xưởng AI', workspace: 'general', rect: { x: 60, y: 60, w: 720, h: 460 }, minimized: false, maximized: false, z: 11 }],
        installedDemos: ['store-tom'],
        decisions: { p1: 'accept' },
        readAll: true,
      }),
    )
    render(
      <WorkspaceShell role="manager" userName="Ca Bản Cũ" navItems={navFor('manager')} htxName={HTX}>
        <p>Trang</p>
      </WorkspaceShell>,
    )

    expect(screen.queryByRole('region', { name: 'Xưởng AI' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Đã cài thử' })).toBeNull()
  })

  it('demo=true keeps every sample screen', () => {
    // `demo` is added by the flag task; the spread keeps this file compiling until then.
    const demoProps = { demo: true }
    render(
      <WorkspaceShell role="manager" userName="Ca Giữ Mẫu" navItems={navFor('manager')} htxName={HTX} {...demoProps}>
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
