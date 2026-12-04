// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import ManagerTasksPage from '@/app/manager/tasks/page'
import OfficerTasksPage from '@/app/officer/tasks/page'
import AccountantTasksPage from '@/app/accountant/tasks/page'

const authMock = jest.fn()
jest.mock('@/auth', () => ({ auth: () => authMock() }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('next/navigation', () => ({ redirect: jest.fn() }))
// The panel is stubbed to show the one prop the page decides: the server reads the switch on each request.
jest.mock('@/components/features/staff-tasks/StaffTaskPanel', () => {
  const ReactLib = require('react')
  return {
    StaffTaskPanel: (props: { role: string; handoverEnabled?: boolean }) =>
      ReactLib.createElement('div', { 'data-testid': 'panel', 'data-role': props.role, 'data-handover': String(props.handoverEnabled) }),
  }
})
jest.mock('@/components/features/staff-tasks/OrphanTasksSection', () => {
  const ReactLib = require('react')
  return { OrphanTasksSection: () => ReactLib.createElement('div', { 'data-testid': 'orphans' }) }
})

const SWITCH = 'DXOS_STAFF_TASK_HANDOVER'
let saved: string | undefined

beforeEach(() => {
  saved = process.env[SWITCH]
  delete process.env[SWITCH]
  authMock.mockImplementation(async () => ({ user: { role: 'manager', id: 'u1' } }))
})
afterEach(() => {
  if (saved === undefined) delete process.env[SWITCH]
  else process.env[SWITCH] = saved
})

test('with the switch off, the manager page passes handoverEnabled false', async () => {
  render(await ManagerTasksPage())
  expect(screen.getByTestId('panel')).toHaveAttribute('data-handover', 'false')
})

test('with the switch on, the manager page passes handoverEnabled true', async () => {
  process.env[SWITCH] = '1'
  render(await ManagerTasksPage())
  expect(screen.getByTestId('panel')).toHaveAttribute('data-handover', 'true')
})

test('the officer page reads the same switch', async () => {
  authMock.mockImplementation(async () => ({ user: { role: 'officer', id: 'u2' } }))
  render(await OfficerTasksPage())
  expect(screen.getByTestId('panel')).toHaveAttribute('data-handover', 'false')
  process.env[SWITCH] = 'true'
  render(await OfficerTasksPage())
  expect(screen.getAllByTestId('panel')[1]).toHaveAttribute('data-handover', 'true')
})

test('the accountant page reads the same switch', async () => {
  authMock.mockImplementation(async () => ({ user: { role: 'accountant', id: 'u3' } }))
  process.env[SWITCH] = '1'
  render(await AccountantTasksPage())
  expect(screen.getByTestId('panel')).toHaveAttribute('data-handover', 'true')
})

test('the orphan section is on the manager page only, and only with the switch on', async () => {
  render(await ManagerTasksPage())
  expect(screen.queryByTestId('orphans')).not.toBeInTheDocument()
  process.env[SWITCH] = '1'
  const { unmount } = render(await ManagerTasksPage())
  expect(screen.getAllByTestId('orphans')).toHaveLength(1)
  unmount()
  authMock.mockImplementation(async () => ({ user: { role: 'officer', id: 'u2' } }))
  render(await OfficerTasksPage())
  expect(screen.queryByTestId('orphans')).not.toBeInTheDocument()
})
