// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { ReactNode } from 'react'
import { render } from '@testing-library/react'
import '@testing-library/jest-dom'
import { auth } from '@/auth'
import ManagerLayout from '@/app/manager/layout'
import OfficerLayout from '@/app/officer/layout'
import FarmerLayout from '@/app/farmer/layout'
import { prisma } from '@/infrastructure/db/prisma.client'
import { logger } from '@/lib/logger'

// The layouts hand the shell a status per open-work source: 'answered' for a real count, 'failed' for a failed one, absent when unknown.
const mockShellProps: { current: { badgeStatus?: Record<string, string> } | null } = { current: null }
const mockOpenCountForUser = jest.fn()
const mockCountUnread = jest.fn()

jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('next/navigation', () => ({ redirect: jest.fn() }))
jest.mock('@/lib/auth/core-token', () => ({ getCoreToken: jest.fn() }))
jest.mock('@/lib/apps/feed-loader', () => ({ loadAppFeed: jest.fn() }))
jest.mock('@/lib/workspace-demo', () => ({ isWorkspaceDemoEnabled: () => false }))
jest.mock('@/infrastructure/db/prisma.client', () => ({
  prisma: {
    household: { findFirst: jest.fn() },
    journalEntry: { count: jest.fn() },
    diseaseReport: { count: jest.fn() },
  },
}))
jest.mock('@/infrastructure/db/agent/PostgresStaffTaskRepository', () => ({
  PostgresStaffTaskRepository: jest.fn().mockImplementation(() => ({ openCountForUser: (...args: unknown[]) => mockOpenCountForUser(...args) })),
}))
jest.mock('@/infrastructure/db/agent/PrismaProposalRepository', () => ({
  PrismaProposalRepository: jest.fn().mockImplementation(() => ({ countOpen: jest.fn().mockResolvedValue(0) })),
}))
jest.mock('@/infrastructure/db/repositories/PrismaHtxProfileRepository', () => ({
  PrismaHtxProfileRepository: jest.fn().mockImplementation(() => ({
    getProfile: jest.fn().mockResolvedValue({ name: 'HTX', address: 'A', enabledPacks: ['tea-core'] }),
  })),
}))
jest.mock('@/infrastructure/db/repositories/prisma-installed-app-repository', () => ({
  PrismaInstalledAppRepository: jest.fn().mockImplementation(() => ({ list: async () => [] })),
}))
jest.mock('@/infrastructure/core/core-gateway.client', () => ({ CoreGatewayClient: jest.fn() }))
jest.mock('@/infrastructure/core/gateway-notification-reader', () => ({
  GatewayNotificationReader: jest.fn().mockImplementation(() => ({ countUnread: (...args: unknown[]) => mockCountUnread(...args) })),
}))
jest.mock('@/components/layout/AppShell', () => ({
  AppShell: (props: { children: ReactNode; badgeStatus?: Record<string, string> }) => {
    mockShellProps.current = props
    return <div>{props.children}</div>
  },
}))

const user = (role: string, htxCode: string | null = 'TC') => ({ user: { id: 'u1', role, name: 'A', htxCode } })

describe('layouts hand the shell the open-work status', () => {
  beforeEach(() => {
    mockShellProps.current = null
    mockOpenCountForUser.mockReset().mockResolvedValue(0)
    mockCountUnread.mockReset().mockResolvedValue(0)
    ;(prisma.household.findFirst as jest.Mock).mockReset().mockResolvedValue({ id: 'h1', phone: null })
    ;(prisma.journalEntry.count as jest.Mock).mockReset().mockResolvedValue(0)
    ;(prisma.diseaseReport.count as jest.Mock).mockReset().mockResolvedValue(0)
  })

  test.each([
    ['manager', ManagerLayout, '/manager/ai', '/manager/tasks'],
    ['officer', OfficerLayout, '/officer/ai', '/officer/tasks'],
  ])('%s: both sources answered when the counts are read', async (role, Layout, ai, tasks) => {
    ;(auth as jest.Mock).mockResolvedValue(user(role))
    render(await Layout({ children: <p>page</p> }))
    expect(mockShellProps.current?.badgeStatus).toEqual({ [ai]: 'answered', [tasks]: 'answered' })
  })

  test.each([
    ['manager', ManagerLayout, '/manager/tasks'],
    ['officer', OfficerLayout, '/officer/tasks'],
  ])('%s: a failed task count is reported as failed, not as zero', async (role, Layout, tasks) => {
    ;(auth as jest.Mock).mockResolvedValue(user(role))
    mockOpenCountForUser.mockRejectedValue(new Error('no table'))
    const logError = jest.spyOn(logger, 'error').mockImplementation(() => undefined)
    render(await Layout({ children: <p>page</p> }))
    expect(logError).toHaveBeenCalled()
    logError.mockRestore()
    expect(mockShellProps.current?.badgeStatus?.[tasks]).toBe('failed')
  })

  test.each([
    ['manager', ManagerLayout],
    ['officer', OfficerLayout],
  ])('%s: no HTX gives no status at all', async (role, Layout) => {
    ;(auth as jest.Mock).mockResolvedValue(user(role, null))
    render(await Layout({ children: <p>page</p> }))
    expect(mockShellProps.current?.badgeStatus).toBeUndefined()
  })

  test('farmer: answered counts with zero are answered; a failed notification read is failed', async () => {
    ;(auth as jest.Mock).mockResolvedValue(user('farmer'))
    mockCountUnread.mockRejectedValue(new Error('gateway down'))
    render(await FarmerLayout({ children: <p>page</p> }))
    expect(mockShellProps.current?.badgeStatus).toEqual({
      '/farmer/journal': 'answered',
      '/farmer/diagnosis': 'answered',
      '/farmer/notifications': 'failed',
    })
  })

  test('farmer: a failed household lookup marks every farmer source failed', async () => {
    ;(auth as jest.Mock).mockResolvedValue(user('farmer'))
    ;(prisma.household.findFirst as jest.Mock).mockRejectedValue(new Error('db down'))
    render(await FarmerLayout({ children: <p>page</p> }))
    expect(mockShellProps.current?.badgeStatus).toEqual({
      '/farmer/journal': 'failed',
      '/farmer/diagnosis': 'failed',
      '/farmer/notifications': 'failed',
    })
  })

  test('farmer: no household means no source status, so the shell shows neither sentence nor error', async () => {
    ;(auth as jest.Mock).mockResolvedValue(user('farmer'))
    ;(prisma.household.findFirst as jest.Mock).mockResolvedValue(null)
    render(await FarmerLayout({ children: <p>page</p> }))
    expect(mockShellProps.current?.badgeStatus).toEqual({})
  })
})
