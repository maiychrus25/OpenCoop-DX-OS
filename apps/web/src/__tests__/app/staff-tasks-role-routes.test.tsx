// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import ManagerTasksPage from '@/app/manager/tasks/page'
import OfficerTasksPage from '@/app/officer/tasks/page'
import AccountantTasksPage from '@/app/accountant/tasks/page'

const authMock = jest.fn()
jest.mock('@/auth', () => ({ auth: () => authMock() }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('next/navigation', () => ({ redirect: jest.fn() }))

const fetchJsonMock = jest.fn()
jest.mock('@/lib/api/fetch-json', () => ({
  fetchJson: (...args: unknown[]) => fetchJsonMock(...args),
  LOAD_FAILED_MESSAGE: 'Không thể tải dữ liệu. Vui lòng thử lại sau.',
}))
const fetchMock = jest.fn()
global.fetch = fetchMock as never

const SWITCH = 'DXOS_STAFF_TASK_HANDOVER'
const ORPHAN_ROUTE = '/api/staff-tasks/orphans'
let saved: string | undefined

beforeEach(() => {
  jest.clearAllMocks()
  saved = process.env[SWITCH]
  process.env[SWITCH] = '1'
  fetchJsonMock.mockImplementation(async (url: string) => (url === ORPHAN_ROUTE ? { orphans: [] } : { tasks: [] }))
})
afterEach(() => {
  if (saved === undefined) delete process.env[SWITCH]
  else process.env[SWITCH] = saved
})

/** Every URL the page asked for, through fetchJson and through fetch. */
const requested = () => [...fetchJsonMock.mock.calls.map((c) => String(c[0])), ...fetchMock.mock.calls.map((c) => String(c[0]))]

test('the manager page, switch on, shows the orphan section and reads its route', async () => {
  authMock.mockImplementation(async () => ({ user: { role: 'manager', id: 'u1' } }))
  render(await ManagerTasksPage())
  expect(await screen.findByText('Việc chưa có người phụ trách')).toBeInTheDocument()
  await waitFor(() => expect(requested()).toContain(ORPHAN_ROUTE))
})

test('the officer page, switch on, never shows the orphan section and never requests the orphan or bulk routes', async () => {
  authMock.mockImplementation(async () => ({ user: { role: 'officer', id: 'u2' } }))
  render(await OfficerTasksPage())
  expect(await screen.findByText('Chưa có việc nào')).toBeInTheDocument()
  expect(screen.queryByText('Việc chưa có người phụ trách')).not.toBeInTheDocument()
  expect(requested().filter((u) => u.includes('/orphans') || u.includes('/reassign-bulk'))).toEqual([])
})

test('the accountant page, switch on, never shows the orphan section and never requests the orphan or bulk routes', async () => {
  authMock.mockImplementation(async () => ({ user: { role: 'accountant', id: 'u3' } }))
  render(await AccountantTasksPage())
  expect(await screen.findByText('Chưa có việc nào')).toBeInTheDocument()
  expect(screen.queryByText('Việc chưa có người phụ trách')).not.toBeInTheDocument()
  expect(requested().filter((u) => u.includes('/orphans') || u.includes('/reassign-bulk'))).toEqual([])
})
