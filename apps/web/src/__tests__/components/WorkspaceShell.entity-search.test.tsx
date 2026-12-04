// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { WorkspaceShell } from '@/components/layout/WorkspaceShell/WorkspaceShell'
import { toNavItems } from '@/lib/navigation/nav-items'
import { menuFor, type Role } from '@/lib/navigation/role-menus'

// The Spotlight (Ctrl+K) searches members and lots through the existing /api/search answer. The client renders what the server
// returns, under the kind the server names; it adds no filter of its own.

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
const COMBOBOX = { name: 'Tìm ứng dụng hoặc thao tác' }

const navFor = (role: Role) => toNavItems(menuFor(role, ['tea-core']))

const HOUSEHOLD = { type: 'HOUSEHOLD', id: 'hh-sample-1', title: 'Hộ Mẫu Một', subtitle: '000 000 0000' }
const LOT = { type: 'LOT', id: 'lot-sample-1', title: 'LO-MAU-01', subtitle: 'Status: DRAFT' }

const answer = (data: unknown[]) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ data }) })

const openSpotlight = (role: Role, value: string) => {
  mockPathname = `/${role}/dashboard`
  render(
    <WorkspaceShell role={role} userName="Ca Tìm Kiếm" navItems={navFor(role)} htxName={HTX}>
      <p>Trang</p>
    </WorkspaceShell>,
  )
  fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
  const input = screen.getByRole('combobox', COMBOBOX)
  fireEvent.change(input, { target: { value } })
  return input
}

describe('Spotlight searches members and lots', () => {
  const originalFetch = global.fetch
  let fetchMock: jest.Mock

  beforeEach(() => {
    localStorage.clear()
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true, writable: true })
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true, writable: true })
    fetchMock = jest.fn()
    global.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('asks the existing search route after the debounce and shows each result with its kind', async () => {
    fetchMock.mockReturnValue(answer([HOUSEHOLD, LOT]))
    openSpotlight('manager', 'Mẫu')

    expect(fetchMock).not.toHaveBeenCalled()
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/search?q=M%E1%BA%ABu', expect.any(Object)))

    const member = await screen.findByRole('option', { name: /Hộ Mẫu Một/ })
    const list = document.getElementById('ws-spotlight-list') as HTMLElement
    expect(within(list).getByText('THÀNH VIÊN & LÔ')).toBeInTheDocument()
    expect(member).toHaveTextContent('Thành viên')
    expect(within(list).getByRole('option', { name: /LO-MAU-01/ })).toHaveTextContent('Lô')
  })

  it('shows the searching state while the answer is pending', async () => {
    fetchMock.mockReturnValue(new Promise(() => undefined))
    openSpotlight('officer', 'Hộ')
    expect(await screen.findByText('Đang tìm kiếm...')).toBeInTheDocument()
  })

  it('shows "Không tìm thấy" when the server answers with no result', async () => {
    fetchMock.mockReturnValue(answer([]))
    openSpotlight('manager', 'Không có')
    expect(await screen.findByText('Không tìm thấy kết quả nào cho "Không có"')).toBeInTheDocument()
  })

  it('shows the error line when the search request fails, and never a "not found"', async () => {
    fetchMock.mockReturnValue(Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) }))
    openSpotlight('manager', 'Lỗi mạng')
    expect(await screen.findByText('Lỗi kết nối. Không thể tìm kiếm lúc này.')).toBeInTheDocument()
    expect(screen.queryByText(/Không tìm thấy kết quả/)).toBeNull()
  })

  it('a one-letter query sends no request', async () => {
    openSpotlight('manager', 'M')
    await new Promise((resolve) => setTimeout(resolve, 350))
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.queryByText('THÀNH VIÊN & LÔ')).toBeNull()
  })

  it('a farmer gets no search request and no member or lot section', async () => {
    openSpotlight('farmer', 'Mẫu')
    await new Promise((resolve) => setTimeout(resolve, 350))
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.queryByText('THÀNH VIÊN & LÔ')).toBeNull()
  })

  it('renders every result the server returns, without a filter of its own', async () => {
    fetchMock.mockReturnValue(answer([HOUSEHOLD, LOT, { type: 'HOUSEHOLD', id: 'hh-sample-2', title: 'Hộ Mẫu Hai', subtitle: '' }]))
    openSpotlight('manager', 'Mẫu')
    const list = document.getElementById('ws-spotlight-list') as HTMLElement
    await within(list).findByRole('option', { name: /Hộ Mẫu Hai/ })
    expect(within(list).getByRole('option', { name: /Hộ Mẫu Một/ })).toBeInTheDocument()
    expect(within(list).getByRole('option', { name: /LO-MAU-01/ })).toBeInTheDocument()
  })

  it('arrow keys move through the results and Enter opens a member in the manager members window', async () => {
    fetchMock.mockReturnValue(answer([HOUSEHOLD, LOT]))
    const input = openSpotlight('manager', 'Mẫu')
    await screen.findByRole('option', { name: /Hộ Mẫu Một/ })

    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(screen.getByRole('option', { name: /LO-MAU-01/ })).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(screen.getByRole('option', { name: /Hộ Mẫu Một/ })).toHaveAttribute('aria-selected', 'true')

    fireEvent.keyDown(input, { key: 'Enter' })
    expect(screen.queryByRole('combobox', COMBOBOX)).toBeNull()
    expect(document.querySelector('iframe[src="/manager/members"]')).not.toBeNull()
  })

  it('a lot opens its own page in the lots window', async () => {
    fetchMock.mockReturnValue(answer([LOT]))
    openSpotlight('manager', 'LO-MAU')
    fireEvent.click(await screen.findByRole('option', { name: /LO-MAU-01/ }))
    expect(document.querySelector('iframe[src="/manager/lots/LO-MAU-01"]')).not.toBeNull()
  })

  it('an officer opens a member detail page in the members window', async () => {
    fetchMock.mockReturnValue(answer([HOUSEHOLD]))
    openSpotlight('officer', 'Mẫu')
    fireEvent.click(await screen.findByRole('option', { name: /Hộ Mẫu Một/ }))
    expect(document.querySelector('iframe[src="/officer/households/hh-sample-1"]')).not.toBeNull()
  })
})
