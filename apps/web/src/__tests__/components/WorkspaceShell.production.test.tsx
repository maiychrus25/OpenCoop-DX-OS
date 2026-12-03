// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { render, screen } from '@testing-library/react'
import { WorkspaceShell } from '@/components/layout/WorkspaceShell/WorkspaceShell'
import { toNavItems } from '@/lib/navigation/nav-items'
import { menuFor } from '@/lib/navigation/role-menus'

jest.mock('next/navigation', () => ({
  usePathname: () => '/manager/dashboard',
  useRouter: () => ({ push: jest.fn() }),
}))

jest.mock('@/components/ui', () => ({
  NotificationBell: ({ role }: { role: string }) => <div data-testid={`bell-${role}`} />,
}))

jest.mock('@/components/layout/RoleSwitcher', () => ({
  RoleSwitcher: () => null,
}))

jest.mock('@/app/actions/signout-action', () => ({
  signOutAction: jest.fn(),
}))

const managerNavItems = (withNotificationsRoute: boolean) =>
  toNavItems(menuFor('manager', ['tea-core'])).filter(
    (item) => withNotificationsRoute || item.href !== '/manager/notifications',
  )

describe('WorkspaceShell in production mode', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('no fake bell without notifications route', () => {
    const view = render(
      <WorkspaceShell role="manager" userName="Manager" navItems={managerNavItems(true)}>
        <p>Trang</p>
      </WorkspaceShell>,
    )
    // The real bell appears only when the notifications route exists (control case).
    expect(screen.getByTestId('bell-manager')).toBeInTheDocument()
    view.unmount()

    render(
      <WorkspaceShell role="manager" userName="Manager" navItems={managerNavItems(false)}>
        <p>Trang</p>
      </WorkspaceShell>,
    )
    expect(screen.queryByTestId('bell-manager')).toBeNull()
    expect(screen.queryByLabelText(/^Thông báo: /)).toBeNull()
  })
})
