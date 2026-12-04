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
})
