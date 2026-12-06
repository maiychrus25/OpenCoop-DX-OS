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
// The panel is stubbed to show the props the page decides: the server reads the switches on each request.
jest.mock('@/components/features/staff-tasks/StaffTaskPanel', () => {
  const ReactLib = require('react')
  return {
    StaffTaskPanel: (props: { role: string; handoverEnabled?: boolean; sopLinkEnabled?: boolean }) =>
      ReactLib.createElement('div', {
        'data-testid': 'panel',
        'data-role': props.role,
        'data-handover': String(props.handoverEnabled),
        'data-sop': String(props.sopLinkEnabled),
      }),
  }
})

const SWITCH = 'DXOS_STAFF_TASK_HANDOVER'
const SOP_SWITCH = 'DXOS_SOP_LINK'
let saved: string | undefined
let savedSop: string | undefined

beforeEach(() => {
  saved = process.env[SWITCH]
  savedSop = process.env[SOP_SWITCH]
  delete process.env[SWITCH]
  delete process.env[SOP_SWITCH]
  authMock.mockImplementation(async () => ({ user: { role: 'manager', id: 'u1' } }))
})
afterEach(() => {
  if (saved === undefined) delete process.env[SWITCH]
  else process.env[SWITCH] = saved
  if (savedSop === undefined) delete process.env[SOP_SWITCH]
  else process.env[SOP_SWITCH] = savedSop
})

// Each tasks page passes its own role and the sample SOP switch: off gives false, on gives true, on every page.
const tasksPages = [
  { role: 'manager', Page: ManagerTasksPage },
  { role: 'officer', Page: OfficerTasksPage },
  { role: 'accountant', Page: AccountantTasksPage },
] as const

describe.each(tasksPages)('$role tasks page passes the sample SOP switch', ({ role, Page }) => {
  test('with DXOS_SOP_LINK off, sopLinkEnabled is false', async () => {
    authMock.mockImplementation(async () => ({ user: { role, id: 'u1' } }))
    render(await Page())
    expect(screen.getByTestId('panel')).toHaveAttribute('data-sop', 'false')
  })

  test('with DXOS_SOP_LINK on, sopLinkEnabled is true', async () => {
    authMock.mockImplementation(async () => ({ user: { role, id: 'u1' } }))
    process.env[SOP_SWITCH] = '1'
    render(await Page())
    expect(screen.getByTestId('panel')).toHaveAttribute('data-sop', 'true')
  })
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

test('the accountant page reads the same switch, off and on', async () => {
  authMock.mockImplementation(async () => ({ user: { role: 'accountant', id: 'u3' } }))
  render(await AccountantTasksPage())
  expect(screen.getByTestId('panel')).toHaveAttribute('data-handover', 'false')
  process.env[SWITCH] = '1'
  render(await AccountantTasksPage())
  expect(screen.getAllByTestId('panel')[1]).toHaveAttribute('data-handover', 'true')
})
