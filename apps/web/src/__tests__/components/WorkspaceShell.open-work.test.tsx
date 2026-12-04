// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { render, screen, within } from '@testing-library/react'
import { WorkspaceShell, type BadgeStatuses } from '@/components/layout/WorkspaceShell/WorkspaceShell'
import { toNavItems } from '@/lib/navigation/nav-items'
import { menuFor, type Role } from '@/lib/navigation/role-menus'

// The home view says "nothing to do" only when the layout answered every open-work source and each count is zero.
// These cases feed the status the layouts pass; the counts are the menu badges.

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
const SENTENCE = 'Chưa có việc cần xử lý'
const FAILED_LINE = 'Chưa tải được việc cần xử lý'

const navFor = (role: Role) => toNavItems(menuFor(role, ['tea-core']))
const withBadges = (role: Role, badges: Record<string, number>) =>
  navFor(role).map((item) => (item.href in badges ? { ...item, badge: badges[item.href] } : item))

const homeRegion = () => screen.getByRole('region', { name: 'Không gian làm việc' })

const renderManager = (navItems: ReturnType<typeof navFor>, badgeStatus?: BadgeStatuses, demo = false) =>
  render(
    <WorkspaceShell role="manager" userName="Ca Việc Mẫu" userId="user-open-work" navItems={navItems} badgeStatus={badgeStatus} htxName={HTX} demo={demo}>
      <p>Trang</p>
    </WorkspaceShell>,
  )

const bothAnswered: BadgeStatuses = { '/manager/ai': 'answered', '/manager/tasks': 'answered' }

describe('WorkspaceShell home: open work is known', () => {
  beforeEach(() => {
    localStorage.clear()
    mockPathname = '/manager/dashboard'
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true, writable: true })
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true, writable: true })
  })

  it('every source answered and every count zero shows the "nothing to do" sentence', () => {
    renderManager(navFor('manager'), bothAnswered)
    expect(within(homeRegion()).getByText(SENTENCE)).toBeInTheDocument()
    expect(screen.queryByText(FAILED_LINE)).toBeNull()
  })

  it('one failed source shows the error line and never the sentence, even when the other count is zero', () => {
    renderManager(navFor('manager'), { '/manager/ai': 'answered', '/manager/tasks': 'failed' })
    expect(within(homeRegion()).getByRole('status')).toHaveTextContent(FAILED_LINE)
    expect(screen.queryByText(SENTENCE)).toBeNull()
  })

  it('a failed source with an open item elsewhere keeps the row and the error line, not the sentence', () => {
    renderManager(withBadges('manager', { '/manager/ai': 3 }), { '/manager/ai': 'answered', '/manager/tasks': 'failed' })
    expect(within(homeRegion()).getByLabelText('3 việc cần xử lý')).toHaveTextContent('3')
    expect(within(homeRegion()).getByRole('status')).toHaveTextContent(FAILED_LINE)
    expect(screen.queryByText(SENTENCE)).toBeNull()
  })

  it('a non-zero count shows its row and no sentence', () => {
    renderManager(withBadges('manager', { '/manager/tasks': 2 }), bothAnswered)
    expect(within(homeRegion()).getByRole('button', { name: /Việc của tôi/ })).toHaveTextContent('2')
    expect(screen.queryByText(SENTENCE)).toBeNull()
    expect(screen.queryByText(FAILED_LINE)).toBeNull()
  })

  it('no status from the layout (role without a source, or unknown) shows neither the sentence nor the error line', () => {
    renderManager(navFor('manager'))
    expect(screen.queryByText(SENTENCE)).toBeNull()
    expect(screen.queryByText(FAILED_LINE)).toBeNull()
  })

  it('a status for a route the menu does not list is ignored, so no sentence', () => {
    renderManager(navFor('manager'), { '/manager/not-in-menu': 'answered' })
    expect(screen.queryByText(SENTENCE)).toBeNull()
  })

  it('the demo never shows the sentence', () => {
    renderManager(navFor('manager'), bothAnswered, true)
    expect(screen.queryByText(SENTENCE)).toBeNull()
  })

  it('a failed status for a route the menu does not list still shows the error line, never the sentence', () => {
    renderManager(navFor('manager'), { '/manager/not-in-menu': 'failed', '/manager/ai': 'answered', '/manager/tasks': 'answered' })
    expect(within(homeRegion()).getByRole('status')).toHaveTextContent(FAILED_LINE)
    expect(screen.queryByText(SENTENCE)).toBeNull()
  })

  it('an answered status for a route the menu does not list blocks the sentence (its count cannot be read)', () => {
    renderManager(navFor('manager'), { '/manager/not-in-menu': 'answered', '/manager/ai': 'answered', '/manager/tasks': 'answered' })
    expect(screen.queryByText(SENTENCE)).toBeNull()
    expect(screen.queryByText(FAILED_LINE)).toBeNull()
  })
})

describe('WorkspaceShell home: the other roles', () => {
  beforeEach(() => {
    localStorage.clear()
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true, writable: true })
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true, writable: true })
  })

  it('officer: every source answered at zero shows the sentence; a failed source shows the error line', () => {
    mockPathname = '/officer/dashboard'
    const { unmount } = render(
      <WorkspaceShell role="officer" userName="Ca Kỹ Thuật" userId="user-officer-open-work" navItems={navFor('officer')} htxName={HTX}
        badgeStatus={{ '/officer/ai': 'answered', '/officer/tasks': 'answered' }}>
        <p>Trang</p>
      </WorkspaceShell>,
    )
    expect(within(homeRegion()).getByText(SENTENCE)).toBeInTheDocument()
    unmount()

    render(
      <WorkspaceShell role="officer" userName="Ca Kỹ Thuật" userId="user-officer-open-work" navItems={navFor('officer')} htxName={HTX}
        badgeStatus={{ '/officer/ai': 'answered', '/officer/tasks': 'failed' }}>
        <p>Trang</p>
      </WorkspaceShell>,
    )
    expect(within(homeRegion()).getByRole('status')).toHaveTextContent(FAILED_LINE)
    expect(screen.queryByText(SENTENCE)).toBeNull()
  })

  it('farmer: answered sources at zero show the sentence; a failed notification read shows the error line, not the sentence', () => {
    mockPathname = '/farmer/dashboard'
    const { unmount } = render(
      <WorkspaceShell role="farmer" userName="Ca Xã Viên" userId="user-farmer-open-work" navItems={navFor('farmer')} htxName={HTX}
        badgeStatus={{ '/farmer/journal': 'answered', '/farmer/diagnosis': 'answered', '/farmer/notifications': 'answered' }}>
        <p>Trang</p>
      </WorkspaceShell>,
    )
    expect(within(homeRegion()).getByText(SENTENCE)).toBeInTheDocument()
    unmount()

    render(
      <WorkspaceShell role="farmer" userName="Ca Xã Viên" userId="user-farmer-open-work" navItems={navFor('farmer')} htxName={HTX}
        badgeStatus={{ '/farmer/journal': 'answered', '/farmer/diagnosis': 'answered', '/farmer/notifications': 'failed' }}>
        <p>Trang</p>
      </WorkspaceShell>,
    )
    expect(within(homeRegion()).getByRole('status')).toHaveTextContent(FAILED_LINE)
    expect(screen.queryByText(SENTENCE)).toBeNull()
  })

  it('farmer without tea-core: notifications alone at zero show the sentence', () => {
    mockPathname = '/farmer/dashboard'
    render(
      <WorkspaceShell role="farmer" userName="Ca Xã Viên" userId="user-farmer-no-tea" navItems={toNavItems(menuFor('farmer', []))} htxName={HTX}
        badgeStatus={{ '/farmer/notifications': 'answered' }}>
        <p>Trang</p>
      </WorkspaceShell>,
    )
    expect(within(homeRegion()).getByText(SENTENCE)).toBeInTheDocument()
    expect(screen.queryByText(FAILED_LINE)).toBeNull()
  })

  it('farmer: a failed journal or report count shows the error line and never the sentence', () => {
    mockPathname = '/farmer/dashboard'
    render(
      <WorkspaceShell role="farmer" userName="Ca Xã Viên" userId="user-farmer-open-work" navItems={navFor('farmer')} htxName={HTX}
        badgeStatus={{ '/farmer/journal': 'failed', '/farmer/diagnosis': 'failed', '/farmer/notifications': 'failed' }}>
        <p>Trang</p>
      </WorkspaceShell>,
    )
    expect(within(homeRegion()).getByRole('status')).toHaveTextContent(FAILED_LINE)
    expect(screen.queryByText(SENTENCE)).toBeNull()
  })

  it('accountant: no status from the layout shows neither the sentence nor the error line', () => {
    mockPathname = '/accountant/dashboard'
    render(
      <WorkspaceShell role="accountant" userName="Ca Kế Toán" userId="user-accountant-open-work" navItems={navFor('accountant')} htxName={HTX}>
        <p>Trang</p>
      </WorkspaceShell>,
    )
    expect(screen.queryByText(SENTENCE)).toBeNull()
    expect(screen.queryByText(FAILED_LINE)).toBeNull()
  })
})
