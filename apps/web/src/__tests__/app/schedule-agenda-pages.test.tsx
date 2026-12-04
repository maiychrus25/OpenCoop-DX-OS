// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import { SWRConfig } from 'swr'
import ManagerSchedulePage from '@/app/manager/schedule/page'
import OfficerSchedulePage from '@/app/officer/schedule/page'
import FarmerSchedulePage from '@/app/farmer/schedule/page'
import * as managerSchedule from '@/app/manager/schedule/page'
import * as officerSchedule from '@/app/officer/schedule/page'

// The harvest calendar is stubbed: its own tests cover it. The stub records the props the page passes.
const mockHarvestCalendar = jest.fn()
jest.mock('@/components/features/schedule/HarvestCalendar', () => ({
  HarvestCalendar: (props: unknown) => {
    mockHarvestCalendar(props)
    return require('react').createElement('div', { 'data-testid': 'harvest-calendar' }, 'Lịch thu hoạch')
  },
}))

const fetchMock = jest.fn()
const originalFetch = global.fetch
const originalFlag = process.env.DXOS_QUICK_NOTES

async function renderPage(page: React.ReactElement) {
  return render(<SWRConfig value={{ provider: () => new Map(), shouldRetryOnError: false, dedupingInterval: 0 }}>{page}</SWRConfig>).container
}

const staffTaskCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/staff-tasks'))

beforeEach(() => {
  jest.clearAllMocks()
  global.fetch = fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ tasks: [] }) }) as never
})
afterEach(() => {
  if (originalFlag === undefined) delete process.env.DXOS_QUICK_NOTES
  else process.env.DXOS_QUICK_NOTES = originalFlag
})
afterAll(() => {
  global.fetch = originalFetch
})

test('the manager and officer schedule pages are rendered per request, so the switch is never frozen at build time', () => {
  expect(managerSchedule.dynamic).toBe('force-dynamic')
  expect(officerSchedule.dynamic).toBe('force-dynamic')
})

describe('manager and officer schedule pages with DXOS_QUICK_NOTES off', () => {
  beforeEach(() => {
    delete process.env.DXOS_QUICK_NOTES
  })

  test('the manager page renders exactly the harvest calendar, with the same props as before, and asks for no tasks', async () => {
    const container = await renderPage(await ManagerSchedulePage())
    expect(container.innerHTML).toBe('<div data-testid="harvest-calendar">Lịch thu hoạch</div>')
    expect(screen.getByTestId('harvest-calendar')).toBeInTheDocument()
    expect(mockHarvestCalendar.mock.calls[0][0]).toEqual({ userRole: 'MANAGER' })
    expect(screen.queryByText('Việc của tôi theo ngày')).not.toBeInTheDocument()
    expect(staffTaskCalls()).toEqual([])
  })

  test('the officer page renders exactly the harvest calendar inside its wrapper, with the same props as before, and asks for no tasks', async () => {
    const container = await renderPage(await OfficerSchedulePage())
    expect(container.innerHTML).toBe('<div><div data-testid="harvest-calendar">Lịch thu hoạch</div></div>')
    expect(screen.getByTestId('harvest-calendar')).toBeInTheDocument()
    expect(mockHarvestCalendar.mock.calls[0][0]).toEqual({ userRole: 'OFFICER' })
    expect(screen.queryByText('Việc của tôi theo ngày')).not.toBeInTheDocument()
    expect(staffTaskCalls()).toEqual([])
  })
})

describe('manager and officer schedule pages with DXOS_QUICK_NOTES on', () => {
  beforeEach(() => {
    process.env.DXOS_QUICK_NOTES = 'true'
  })

  test('the manager page shows the agenda under the harvest calendar and asks for the caller\'s tasks', async () => {
    await renderPage(await ManagerSchedulePage())
    expect(screen.getByTestId('harvest-calendar')).toBeInTheDocument()
    expect(mockHarvestCalendar.mock.calls[0][0]).toEqual({ userRole: 'MANAGER' })
    expect(await screen.findByText('Chưa có việc nào đang mở.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Việc của tôi theo ngày' })).toBeInTheDocument()
    expect(staffTaskCalls()).toEqual([['/api/staff-tasks?scope=mine']])
    expect(screen.getByRole('link', { name: 'Mở việc' })).toHaveAttribute('href', '/manager/tasks')
  })

  test('the officer page links to the officer tasks page', async () => {
    await renderPage(await OfficerSchedulePage())
    expect(await screen.findByText('Chưa có việc nào đang mở.')).toBeInTheDocument()
    expect(mockHarvestCalendar.mock.calls[0][0]).toEqual({ userRole: 'OFFICER' })
    expect(screen.getByRole('link', { name: 'Mở việc' })).toHaveAttribute('href', '/officer/tasks')
  })

  test('the farmer page never shows the agenda, even with the switch on', async () => {
    await renderPage(await FarmerSchedulePage())
    expect(screen.getByTestId('harvest-calendar')).toBeInTheDocument()
    expect(mockHarvestCalendar.mock.calls[0][0]).toEqual({ userRole: 'FARMER' })
    expect(screen.queryByText('Việc của tôi theo ngày')).not.toBeInTheDocument()
    expect(staffTaskCalls()).toEqual([])
  })
})
