// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { WorkspaceShell } from '@/components/layout/WorkspaceShell/WorkspaceShell'
import { toNavItems } from '@/lib/navigation/nav-items'
import { menuFor, type Role } from '@/lib/navigation/role-menus'

// The Spotlight (Ctrl+K) searches members, parcels and lots through the existing /api/search answer, only when the server
// switch is on, the role is manager or officer, and the cooperative has the tea pack. The client renders what the server returns.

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
const SWITCH_ON_NAME = { name: 'Tìm ứng dụng, thành viên, thửa đất hoặc lô' }
const GROUP_NAME = 'Thành viên, thửa đất và lô'

const navFor = (role: Role, packs: string[] = ['tea-core']) => toNavItems(menuFor(role, packs))

const HOUSEHOLD = { type: 'HOUSEHOLD', id: 'hh-sample-1', title: 'Hộ Mẫu Một', subtitle: '000 000 0000' }
const LOT = { type: 'LOT', id: 'lot-sample-1', title: 'LO-MAU-01', subtitle: 'Status: DRAFT' }

const answer = (data: unknown[]) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ data }) })

interface OpenOptions {
  entitySearch?: boolean
  navItems?: ReturnType<typeof navFor>
  userId?: string
}

const renderShell = (role: Role, options: OpenOptions = {}) => {
  mockPathname = `/${role}/dashboard`
  return render(
    <WorkspaceShell
      role={role}
      userName="Ca Tìm Kiếm"
      userId={options.userId}
      navItems={options.navItems ?? navFor(role)}
      htxName={HTX}
      entitySearch={options.entitySearch ?? true}
    >
      <p>Trang</p>
    </WorkspaceShell>,
  )
}

const openSpotlight = (role: Role, value: string, options: OpenOptions = {}) => {
  renderShell(role, options)
  fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
  const input = screen.getByRole('combobox')
  fireEvent.change(input, { target: { value } })
  return input
}

const listbox = () => document.getElementById('ws-spotlight-list') as HTMLElement
const dialog = () => screen.getByTestId('spotlight-dialog')
const statusRegion = () => within(dialog()).getByRole('status')

describe('Spotlight searches members, parcels and lots', () => {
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

  describe('switch and gates', () => {
    it('switch off: old label and placeholder, no request, no group', async () => {
      const input = openSpotlight('manager', 'Mẫu', { entitySearch: false })
      expect(screen.getByRole('combobox', { name: 'Tìm ứng dụng hoặc thao tác' })).toBe(input)
      expect(input).toHaveAttribute('placeholder', 'Tìm ứng dụng hoặc thao tác…')
      await new Promise((resolve) => setTimeout(resolve, 350))
      expect(fetchMock).not.toHaveBeenCalled()
      expect(screen.queryByRole('group', { name: GROUP_NAME })).toBeNull()
    })

    it('switch on: the label and placeholder name members, parcels and lots', () => {
      const input = openSpotlight('manager', 'Mẫu')
      expect(input).toHaveAttribute('placeholder', 'Tìm ứng dụng, thành viên, thửa đất hoặc lô…')
    })

    it('a cooperative without the tea pack gets no request and no "not found"', async () => {
      openSpotlight('manager', 'Mẫu', { navItems: navFor('manager', []) })
      await new Promise((resolve) => setTimeout(resolve, 350))
      expect(fetchMock).not.toHaveBeenCalled()
      expect(screen.queryByRole('group', { name: GROUP_NAME })).toBeNull()
      expect(statusRegion()).toHaveTextContent('Không thấy ứng dụng hoặc thao tác phù hợp.')
      expect(screen.queryByText(/Không tìm thấy kết quả/)).toBeNull()
    })

    it('a one-letter query sends no request', async () => {
      openSpotlight('manager', 'M')
      await new Promise((resolve) => setTimeout(resolve, 350))
      expect(fetchMock).not.toHaveBeenCalled()
      expect(screen.queryByRole('group', { name: GROUP_NAME })).toBeNull()
    })

    it('a farmer gets no request and no members section, even with the switch on', async () => {
      openSpotlight('farmer', 'Mẫu')
      await new Promise((resolve) => setTimeout(resolve, 350))
      expect(fetchMock).not.toHaveBeenCalled()
      expect(screen.queryByRole('group', { name: GROUP_NAME })).toBeNull()
    })
  })

  describe('results', () => {
    it('asks the existing search route after the debounce and names each result kind', async () => {
      fetchMock.mockReturnValue(answer([HOUSEHOLD, LOT]))
      openSpotlight('manager', 'Mẫu')

      expect(fetchMock).not.toHaveBeenCalled()
      await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/search?q=M%E1%BA%ABu', expect.any(Object)))

      const member = await screen.findByRole('option', { name: /Hộ Mẫu Một/ })
      expect(within(listbox()).getByRole('group', { name: GROUP_NAME })).toBeInTheDocument()
      expect(within(listbox()).getByText('THÀNH VIÊN, THỬA ĐẤT VÀ LÔ')).toBeInTheDocument()
      expect(member).toHaveTextContent('Thành viên')
      expect(within(listbox()).getByRole('option', { name: /LO-MAU-01/ })).toHaveTextContent('Lô')
    })

    it('renders every result the server returns, parcels included, without a filter of its own', async () => {
      fetchMock.mockReturnValue(answer([
        HOUSEHOLD,
        LOT,
        { type: 'HOUSEHOLD', id: 'hh-sample-2', title: 'Hộ Mẫu Hai', subtitle: '' },
        { type: 'PARCEL', id: 'pc-sample-1', title: 'THUA-MAU-1', subtitle: 'Hộ: Hộ Mẫu Một' },
      ]))
      openSpotlight('manager', 'Mẫu')
      await within(listbox()).findByRole('option', { name: /Hộ Mẫu Hai/ })
      expect(within(listbox()).getByRole('option', { name: /^Hộ Mẫu Một/ })).toBeInTheDocument()
      expect(within(listbox()).getByRole('option', { name: /LO-MAU-01/ })).toBeInTheDocument()
      expect(within(listbox()).getByRole('option', { name: /^THUA-MAU-1/ })).toHaveTextContent('Thửa đất')
    })

    it('shows the searching message while the answer is pending', async () => {
      fetchMock.mockReturnValue(new Promise(() => undefined))
      openSpotlight('officer', 'Hộ')
      expect(await screen.findByText('Đang tìm kiếm...')).toBeInTheDocument()
      expect(statusRegion()).toHaveTextContent('Đang tìm kiếm...')
    })

    it('shows "Không tìm thấy" when the server answers with no result', async () => {
      fetchMock.mockReturnValue(answer([]))
      openSpotlight('manager', 'Không có')
      expect(await screen.findByText('Không tìm thấy kết quả nào cho "Không có"')).toBeInTheDocument()
    })

    it('a failed answer shows the error line and never "not found"', async () => {
      fetchMock.mockReturnValue(Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) }))
      openSpotlight('manager', 'Lỗi mạng')
      expect(await screen.findByText('Lỗi kết nối. Không thể tìm kiếm lúc này.')).toBeInTheDocument()
      expect(screen.queryByText(/Không tìm thấy kết quả/)).toBeNull()
    })

    it('a network failure shows the error line too', async () => {
      fetchMock.mockReturnValue(Promise.reject(new TypeError('network down')))
      openSpotlight('manager', 'Mạng')
      expect(await screen.findByText('Lỗi kết nối. Không thể tìm kiếm lúc này.')).toBeInTheDocument()
    })

    it('a slow answer to an old query, arriving after a newer query, is never shown', async () => {
      let resolveOld: (value: unknown) => void = () => undefined
      const oldAnswer = new Promise((resolve) => { resolveOld = resolve })
      fetchMock.mockImplementation((url: string) => (url.endsWith('M%E1%BA%ABu')
        ? oldAnswer
        : answer([{ type: 'HOUSEHOLD', id: 'hh-new', title: 'Hộ Mẫu Hai', subtitle: '' }])))

      const input = openSpotlight('manager', 'Mẫu')
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
      fireEvent.change(input, { target: { value: 'Mẫu Hai' } })

      expect(await within(listbox()).findByRole('option', { name: /Hộ Mẫu Hai/ })).toBeInTheDocument()
      await act(async () => {
        resolveOld({ ok: true, status: 200, json: () => Promise.resolve({ data: [HOUSEHOLD] }) })
        await Promise.resolve()
      })
      expect(within(listbox()).queryByRole('option', { name: /Hộ Mẫu Một/ })).toBeNull()
      expect(within(listbox()).getByRole('option', { name: /Hộ Mẫu Hai/ })).toBeInTheDocument()
    })

    it('closing while a request is pending aborts it and shows no error', async () => {
      fetchMock.mockImplementation((_url: string, init: { signal: AbortSignal }) => new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))
      }))
      openSpotlight('manager', 'Mẫu')
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
      const signal = fetchMock.mock.calls[0][1].signal as AbortSignal
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(signal.aborted).toBe(true)
      expect(screen.queryByTestId('spotlight-dialog')).toBeNull()
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(screen.queryByText('Lỗi kết nối. Không thể tìm kiếm lúc này.')).toBeNull()
    })

    it('Escape with results showing closes the Spotlight', async () => {
      fetchMock.mockReturnValue(answer([HOUSEHOLD]))
      openSpotlight('manager', 'Mẫu')
      await screen.findByRole('option', { name: /Hộ Mẫu Một/ })
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(screen.queryByTestId('spotlight-dialog')).toBeNull()
    })

    it('the status region is always mounted, empty when there is nothing to say', () => {
      openSpotlight('manager', '', { entitySearch: false })
      expect(statusRegion()).toBeEmptyDOMElement()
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
      expect(screen.queryByRole('combobox', SWITCH_ON_NAME)).toBeNull()
      expect(document.querySelector('iframe[src="/manager/members"]')).not.toBeNull()
    })

    it('a lot opens its own page in the lots window', async () => {
      fetchMock.mockReturnValue(answer([LOT]))
      openSpotlight('manager', 'LO-MAU')
      fireEvent.click(await screen.findByRole('option', { name: /LO-MAU-01/ }))
      expect(document.querySelector('iframe[src="/manager/lots/LO-MAU-01"]')).not.toBeNull()
    })

    it('an officer opens a household detail page in the members window', async () => {
      fetchMock.mockReturnValue(answer([HOUSEHOLD]))
      openSpotlight('officer', 'Mẫu')
      fireEvent.click(await screen.findByRole('option', { name: /Hộ Mẫu Một/ }))
      expect(document.querySelector('iframe[src="/officer/households/hh-sample-1"]')).not.toBeNull()
    })

    it('an officer lot opens the lots list', async () => {
      fetchMock.mockReturnValue(answer([LOT]))
      openSpotlight('officer', 'LO-MAU')
      fireEvent.click(await screen.findByRole('option', { name: /LO-MAU-01/ }))
      expect(document.querySelector('iframe[src="/officer/lots"]')).not.toBeNull()
    })

    it('a result whose page leaves the route (dot segment) opens no window', async () => {
      fetchMock.mockReturnValue(answer([{ type: 'LOT', id: 'lot-x', title: '..', subtitle: '' }]))
      openSpotlight('manager', 'Mẫu')
      fireEvent.click(await screen.findByRole('option', { name: /\.\./ }))
      expect(document.querySelector('iframe[src="/manager/lots/.."]')).toBeNull()
      expect(document.querySelector('[data-workspace-app]')).toBeNull()
    })

    it('a result outside the catalogue opens no window', async () => {
      const officerWithoutHouseholds = navFor('officer').filter((item) => item.href !== '/officer/households')
      fetchMock.mockReturnValue(answer([HOUSEHOLD]))
      openSpotlight('officer', 'Mẫu', { navItems: officerWithoutHouseholds })
      fireEvent.click(await screen.findByRole('option', { name: /Hộ Mẫu Một/ }))
      expect(document.querySelector('iframe[src="/officer/households/hh-sample-1"]')).toBeNull()
      expect(document.querySelector('[data-workspace-app]')).toBeNull()
    })

    it('the window filter drops a sub-page window when its catalogue route leaves the menu on re-render', async () => {
      fetchMock.mockReturnValue(answer([HOUSEHOLD]))
      const navItems = navFor('officer')
      const view = renderShell('officer', { navItems })
      fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
      fireEvent.change(screen.getByRole('combobox', SWITCH_ON_NAME), { target: { value: 'Mẫu' } })
      fireEvent.click(await screen.findByRole('option', { name: /Hộ Mẫu Một/ }))
      expect(document.querySelector('iframe[src="/officer/households/hh-sample-1"]')).not.toBeNull()

      // Control: the same catalogue keeps the window.
      view.rerender(
        <WorkspaceShell role="officer" userName="Ca Tìm Kiếm" navItems={navItems} htxName={HTX} entitySearch>
          <p>Trang</p>
        </WorkspaceShell>,
      )
      expect(document.querySelector('iframe[src="/officer/households/hh-sample-1"]')).not.toBeNull()

      // The catalogue changes (the households route is gone): the windows memo recomputes and drops the window.
      view.rerender(
        <WorkspaceShell role="officer" userName="Ca Tìm Kiếm" navItems={navItems.filter((item) => item.href !== '/officer/households')}
          htxName={HTX} entitySearch>
          <p>Trang</p>
        </WorkspaceShell>,
      )
      expect(document.querySelector('iframe[src="/officer/households/hh-sample-1"]')).toBeNull()
    })
  })
})
