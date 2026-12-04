// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { render, screen } from '@testing-library/react'
import ManagerCareQueuePage from '@/app/manager/care-queue/page'
import OfficerCareQueuePage from '@/app/officer/care-queue/page'
import { auth } from '@/auth'
import { requireTenant } from '@/lib/api/tenant'

jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/components/features/care-queue/CareQueuePanel', () => ({
  CareQueuePanel: (props: { role: string; viewerId: string }) => <div data-testid="panel">{`${props.role}:${props.viewerId}`}</div>,
}))
jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => {
    throw new Error('NEXT_NOT_FOUND')
  }),
  redirect: jest.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`)
  }),
}))

const mockedAuth = auth as unknown as jest.Mock
const mockedTenant = requireTenant as unknown as jest.Mock
const previous = process.env.DXOS_CARE_TICKETS

afterEach(() => {
  if (previous === undefined) delete process.env.DXOS_CARE_TICKETS
  else process.env.DXOS_CARE_TICKETS = previous
})

beforeEach(() => {
  jest.clearAllMocks()
  mockedAuth.mockResolvedValue({ user: { id: 'u-1', role: 'manager' } })
  mockedTenant.mockResolvedValue({ role: 'manager' })
})

describe('the care queue pages', () => {
  test.each([
    ['manager', ManagerCareQueuePage],
    ['officer', OfficerCareQueuePage],
  ])('the %s page with the switch off is not found, before the session is read', async (_role, Page) => {
    delete process.env.DXOS_CARE_TICKETS
    await expect(Page()).rejects.toThrow('NEXT_NOT_FOUND')
    expect(mockedAuth).not.toHaveBeenCalled()
  })

  test('the manager page with the switch on renders the queue for a manager', async () => {
    process.env.DXOS_CARE_TICKETS = 'true'
    render(await ManagerCareQueuePage())
    expect(screen.getByText('manager:u-1')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Phiếu chăm sóc' })).toBeInTheDocument()
  })

  test('the officer page with the switch on renders the queue for an officer', async () => {
    process.env.DXOS_CARE_TICKETS = '1'
    mockedAuth.mockResolvedValue({ user: { id: 'u-2', role: 'officer' } })
    mockedTenant.mockResolvedValue({ role: 'officer' })
    render(await OfficerCareQueuePage())
    expect(screen.getByText('officer:u-2')).toBeInTheDocument()
  })

  test('an officer opening the manager page is sent to unauthorized', async () => {
    process.env.DXOS_CARE_TICKETS = 'true'
    mockedAuth.mockResolvedValue({ user: { id: 'u-2', role: 'officer' } })
    await expect(ManagerCareQueuePage()).rejects.toThrow('REDIRECT:/unauthorized')
  })

  test('a manager opening the officer page is sent to unauthorized', async () => {
    process.env.DXOS_CARE_TICKETS = 'true'
    await expect(OfficerCareQueuePage()).rejects.toThrow('REDIRECT:/unauthorized')
  })

  test('no session goes to login', async () => {
    process.env.DXOS_CARE_TICKETS = 'true'
    mockedAuth.mockResolvedValue(null)
    await expect(ManagerCareQueuePage()).rejects.toThrow('REDIRECT:/login')
  })
})
