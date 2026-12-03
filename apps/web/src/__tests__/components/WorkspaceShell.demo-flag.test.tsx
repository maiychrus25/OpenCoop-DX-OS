// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { render, screen } from '@testing-library/react'
import * as loginPage from '@/app/(auth)/login/page'
import { LoginForm } from '@/app/(auth)/login/_components/login-form'
import { WorkspaceShell } from '@/components/layout/WorkspaceShell/WorkspaceShell'
import { toNavItems } from '@/lib/navigation/nav-items'
import { menuFor } from '@/lib/navigation/role-menus'

// The "Chế độ trình diễn" band and the demo accounts box follow the server-side flag, passed down as `demo`.

jest.mock('next/navigation', () => ({
  usePathname: () => '/manager/dashboard',
  useRouter: () => ({ push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  signIn: jest.fn(),
}))

jest.mock('@/components/ui', () => ({
  ...jest.requireActual('@/components/ui'),
  NotificationBell: () => null,
}))

jest.mock('@/components/layout/RoleSwitcher', () => ({
  RoleSwitcher: () => null,
}))

jest.mock('@/app/actions/signout-action', () => ({
  signOutAction: jest.fn(),
}))

const BAND_TEXT = 'Chế độ trình diễn: dữ liệu mẫu'

// Renders the real login page with the server env set, then restores it.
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

describe('workspace demo flag', () => {
  const navItems = toNavItems(menuFor('manager', ['tea-core']))

  it('shows no band on the shell when the flag is off', () => {
    render(
      <WorkspaceShell role="manager" userName="Cờ Tắt" navItems={navItems} htxName="HTX Mẫu">
        <p>Trang</p>
      </WorkspaceShell>,
    )

    expect(screen.queryByText(BAND_TEXT)).toBeNull()
    expect(screen.getByTestId('workspace-shell')).not.toHaveAttribute('data-demo')
  })

  it('shows the band on the shell, above the system bar, when the flag is on', () => {
    render(
      <WorkspaceShell role="manager" userName="Cờ Bật" navItems={navItems} htxName="HTX Mẫu" demo>
        <p>Trang</p>
      </WorkspaceShell>,
    )

    expect(screen.getByText(BAND_TEXT)).toHaveAttribute('role', 'status')
    expect(screen.getByTestId('workspace-shell')).toHaveAttribute('data-demo', 'true')
  })

  it('shows no demo accounts box on the login page when the flag is off', () => {
    render(<LoginForm />)

    expect(screen.queryByText('Tài khoản trải nghiệm nhanh')).toBeNull()
    expect(document.querySelector('[data-testid^="demo-login-"]')).toBeNull()
  })

  it('shows the demo accounts box on the login page when the flag is on', () => {
    render(<LoginForm demo />)

    expect(screen.getByText('Tài khoản trải nghiệm nhanh')).toBeInTheDocument()
    expect(screen.getByTestId('demo-login-manager_tc')).toBeInTheDocument()
  })

  it('the login page passes the server flag through: band and box on in demo', () => {
    renderLoginPage('1', 'demo')

    expect(screen.getByText(BAND_TEXT)).toHaveAttribute('role', 'status')
    expect(screen.getByTestId('demo-login-manager_tc')).toBeInTheDocument()
  })

  it('the login page shows neither band nor box in production, even with the flag on', () => {
    renderLoginPage('1', 'production')

    expect(screen.queryByText(BAND_TEXT)).toBeNull()
    expect(document.querySelector('[data-testid^="demo-login-"]')).toBeNull()
  })
})
