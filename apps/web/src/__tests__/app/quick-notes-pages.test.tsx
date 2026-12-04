// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import ManagerNotesPage from '@/app/manager/notes/page'
import OfficerNotesPage from '@/app/officer/notes/page'
import AccountantNotesPage from '@/app/accountant/notes/page'
import { auth } from '@/auth'
import { requireTenant } from '@/lib/api/tenant'

// next/navigation's notFound and redirect throw; the test reads which one ran.
jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => {
    throw new Error('NOT_FOUND')
  }),
  redirect: jest.fn((to: string) => {
    throw new Error(`REDIRECT ${to}`)
  }),
}))
jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/components/features/quick-notes/QuickNotesPanel', () => ({
  QuickNotesPanel: ({ role }: { role: string }) => <div data-testid="notes-panel">{role}</div>,
}))

const SWITCH = 'DXOS_QUICK_NOTES'
const session = (role: string) => ({ user: { id: 'u1', role, name: 'Người dùng' } })

const pages = [
  { role: 'manager', Page: ManagerNotesPage },
  { role: 'officer', Page: OfficerNotesPage },
  { role: 'accountant', Page: AccountantNotesPage },
] as const

beforeEach(() => {
  jest.clearAllMocks()
  ;(requireTenant as jest.Mock).mockResolvedValue({ userId: 'u1', role: 'manager', htxCode: 'HTX', htxProfileId: 'htx' })
})

afterEach(() => {
  delete process.env[SWITCH]
})

describe.each(pages)('$role notes page', ({ role, Page }) => {
  test('with the switch off it is a 404 before the session is read', async () => {
    delete process.env[SWITCH]
    await expect(Page()).rejects.toThrow('NOT_FOUND')
    expect(auth).not.toHaveBeenCalled()
    expect(requireTenant).not.toHaveBeenCalled()
  })

  test('with the switch on it renders the panel for its own role', async () => {
    process.env[SWITCH] = '1'
    ;(auth as jest.Mock).mockResolvedValue(session(role))
    render(await Page())
    expect(screen.getByRole('heading', { name: 'Ghi chú nhanh' })).toBeInTheDocument()
    expect(screen.getByTestId('notes-panel')).toHaveTextContent(role)
  })

  test('the switch also accepts "true"; anything else keeps it off', async () => {
    process.env[SWITCH] = 'true'
    ;(auth as jest.Mock).mockResolvedValue(session(role))
    render(await Page())
    expect(screen.getByTestId('notes-panel')).toBeInTheDocument()
    process.env[SWITCH] = 'yes'
    await expect(Page()).rejects.toThrow('NOT_FOUND')
  })

  test('no session goes to login; another role goes to unauthorized', async () => {
    process.env[SWITCH] = '1'
    ;(auth as jest.Mock).mockResolvedValue(null)
    await expect(Page()).rejects.toThrow('REDIRECT /login')
    ;(auth as jest.Mock).mockResolvedValue(session('farmer'))
    await expect(Page()).rejects.toThrow('REDIRECT /unauthorized')
  })
})
