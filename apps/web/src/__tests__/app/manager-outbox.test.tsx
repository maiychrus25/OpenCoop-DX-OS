// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { render, screen } from '@testing-library/react'
import { requireTenant } from '@/lib/api/tenant'
import { prisma } from '@/infrastructure/db/prisma.client'
import ManagerEventsPage from '@/app/manager/ai/events/page'

jest.mock('next/navigation', () => ({
  redirect: (path: string) => { throw new Error(path) },
}))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/infrastructure/db/prisma.client', () => ({ prisma: { $queryRaw: jest.fn() } }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }))

const query = prisma.$queryRaw as jest.Mock
const tenant = requireTenant as jest.Mock

beforeEach(() => {
  jest.clearAllMocks()
  tenant.mockResolvedValue({ role: 'manager', htxCode: 'TC' })
})

it('queries only event metadata for the active HTX and renders the real result', async () => {
  query.mockResolvedValue([{ id: BigInt(12), topic: 'tea.lot.ready', occurred_at: new Date('2026-12-02T00:00:00Z') }])
  render(await ManagerEventsPage())
  expect(query.mock.calls[0][1]).toBe('TC')
  const sql = query.mock.calls[0][0].join('?')
  expect(sql).toMatch(/WHERE htx_code = \?/)
  expect(sql).not.toMatch(/payload|subject|outbox_subscriptions/)
  expect(screen.getByText('tea.lot.ready')).toBeInTheDocument()
})

it('rejects another role before reading the outbox', async () => {
  tenant.mockResolvedValue({ role: 'officer', htxCode: 'TC' })
  await expect(ManagerEventsPage()).rejects.toThrow('/unauthorized')
  expect(query).not.toHaveBeenCalled()
})

it('offers a reload when the outbox cannot be queried', async () => {
  query.mockRejectedValue(new Error('Unavailable'))
  render(await ManagerEventsPage())
  expect(screen.getByRole('alert')).toHaveTextContent('Chưa tải được sự kiện')
  expect(screen.getByRole('link', { name: 'Tải lại' })).toHaveAttribute('href', '/manager/ai/events')
})
