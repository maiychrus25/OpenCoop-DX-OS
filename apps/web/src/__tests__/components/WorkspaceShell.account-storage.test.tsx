// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { fireEvent, render, screen } from '@testing-library/react'
import { WorkspaceShell } from '@/components/layout/WorkspaceShell/WorkspaceShell'
import { signOutAction } from '@/app/actions/signout-action'
import { toNavItems } from '@/lib/navigation/nav-items'
import { menuFor } from '@/lib/navigation/role-menus'

// Preferences and notes are keyed by userId, htxCode and role (Bảng 2, answer 3). These cases use two
// accounts on one browser profile, one of them with the same display name as the other.

jest.mock('next/navigation', () => ({
  usePathname: () => '/manager/dashboard',
  useRouter: () => ({ push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  signIn: jest.fn(),
}))

jest.mock('@/components/layout/RoleSwitcher', () => ({
  RoleSwitcher: () => null,
}))

jest.mock('@/app/actions/signout-action', () => ({
  signOutAction: jest.fn(),
}))

const navItems = toNavItems(menuFor('manager', ['tea-core']))
const HTX = 'HTX Mẫu'

const renderAccount = (userId: string, userName: string) =>
  render(
    <WorkspaceShell role="manager" userId={userId} htxCode="TC" userName={userName} htxName={HTX} navItems={navItems}>
      <p>Trang</p>
    </WorkspaceShell>,
  )

// Every localStorage key the Workspace wrote for this profile, read the way a single user would see them.
const storedKeys = () => Object.keys(localStorage)

describe('Workspace account storage', () => {
  beforeEach(() => {
    localStorage.clear()
    jest.clearAllMocks()
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true, writable: true })
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true, writable: true })
  })

  it('a second account with the same display name never sees the first account note', () => {
    const first = renderAccount('user-first', 'Trùng Tên')
    fireEvent.change(screen.getByLabelText('Nội dung ghi chú cá nhân'), { target: { value: 'Ghi chú riêng của người thứ nhất' } })
    first.unmount()

    renderAccount('user-second', 'Trùng Tên')
    expect(screen.getByLabelText('Nội dung ghi chú cá nhân')).toHaveValue('')
  })

  it('keys storage by userId, htxCode and role, never by the display name', () => {
    renderAccount('user-named', 'Tên Hiển Thị Riêng')

    const keys = storedKeys()
    expect(keys.length).toBeGreaterThan(0)
    for (const key of keys) {
      expect(key).not.toContain('Tên Hiển Thị Riêng')
    }
    expect(keys.some((key) => key.includes('user-named'))).toBe(true)
  })

  it('sign-out removes only the demo fields and keeps the layout and personal notes', () => {
    renderAccount('user-signout', 'Ca Đăng Xuất')
    fireEvent.change(screen.getByLabelText('Nội dung ghi chú cá nhân'), { target: { value: 'Ghi chú giữ lại' } })
    const prefsKey = storedKeys().find((key) => key.startsWith('opencoop-ws-v2:'))!
    const notesKey = storedKeys().find((key) => key.startsWith('opencoop-notes:'))!

    // Demo fields written by an older build while this account was signed in.
    const stored = JSON.parse(localStorage.getItem(prefsKey)!) as Record<string, unknown>
    localStorage.setItem(prefsKey, JSON.stringify({ ...stored, installedDemos: ['store-tom'], decisions: { p1: 'accept' } }))

    fireEvent.click(screen.getByRole('button', { name: `Hợp tác xã và tài khoản Ca Đăng Xuất` }))
    fireEvent.click(screen.getByRole('button', { name: /Đăng xuất/ }))

    expect(signOutAction).toHaveBeenCalledTimes(1)
    const afterSignOut = JSON.parse(localStorage.getItem(prefsKey)!) as Record<string, unknown>
    expect(afterSignOut).not.toHaveProperty('installedDemos')
    expect(afterSignOut).not.toHaveProperty('decisions')
    expect(afterSignOut).toHaveProperty('windows')
    expect(localStorage.getItem(notesKey)).toContain('Ghi chú giữ lại')
  })

  it('a session without userId reads and stores nothing, so its state is never shared', () => {
    const renderWithoutId = () =>
      render(
        <WorkspaceShell role="manager" htxCode="TC" userName="Không Mã" htxName={HTX} navItems={navItems}>
          <p>Trang</p>
        </WorkspaceShell>,
      )
    const first = renderWithoutId()
    fireEvent.change(screen.getByLabelText('Nội dung ghi chú cá nhân'), { target: { value: 'Ghi chú không mã' } })
    first.unmount()

    expect(storedKeys().filter((key) => /^opencoop-(ws|notes|dock)/.test(key))).toEqual([])
    renderWithoutId()
    expect(screen.getByLabelText('Nội dung ghi chú cá nhân')).toHaveValue('')
  })

  it('no Workspace code enumerates browser storage, so no code path can read another key', () => {
    const dir = join(__dirname, '..', '..', 'components', 'layout', 'WorkspaceShell')
    const files = readdirSync(dir).filter((name) => /\.(ts|tsx)$/.test(name))
    const enumeration = /localStorage\.(key|length)\b|Object\.(keys|entries|values)\(\s*(window\.)?localStorage|for\s*\([^)]*\bin\s+(window\.)?localStorage/
    for (const name of files) {
      expect({ file: name, enumerates: enumeration.test(readFileSync(join(dir, name), 'utf8')) }).toEqual({ file: name, enumerates: false })
    }
  })
})
