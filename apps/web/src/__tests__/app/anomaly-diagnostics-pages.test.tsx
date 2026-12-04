// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { render } from '@testing-library/react'
import '@testing-library/jest-dom'
import { notFound, redirect } from 'next/navigation'
import { requireTenant } from '@/lib/api/tenant'
import { isAnomalyDrilldownEnabled } from '@/lib/flags/anomaly-drilldown'

const panelProps: unknown[] = []
jest.mock('@/components/features/anomaly-drilldown/AnomalyDrilldownPanel', () => ({
  AnomalyDrilldownPanel: (props: unknown) => {
    panelProps.push(props)
    return null
  },
}))
jest.mock('@/lib/flags/anomaly-drilldown', () => ({ isAnomalyDrilldownEnabled: jest.fn() }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => {
    throw new Error('NEXT_NOT_FOUND')
  }),
  redirect: jest.fn(() => {
    throw new Error('NEXT_REDIRECT')
  }),
}))

import ManagerDiagnosticsPage from '@/app/manager/diagnostics/page'
import AccountantDiagnosticsPage from '@/app/accountant/diagnostics/page'
import OfficerDiagnosticsPage from '@/app/officer/diagnostics/page'

const mockFlag = isAnomalyDrilldownEnabled as jest.Mock
const mockTenant = requireTenant as jest.Mock
const tenantWith = (role: string) => ({ userId: 'u1', role, htxCode: 'TC', htxProfileId: 'htx-1', enabledPacks: ['tea-core'] })

beforeEach(() => {
  jest.clearAllMocks()
  panelProps.length = 0
})

describe.each([
  ['manager', ManagerDiagnosticsPage, ['ticket.void_rate', 'batch.out_of_band_rate']],
  ['accountant', AccountantDiagnosticsPage, ['ticket.void_rate']],
  ['officer', OfficerDiagnosticsPage, ['batch.out_of_band_rate']],
] as const)('%s diagnostics page', (role, Page, signals) => {
  test('with the switch off the page is notFound, before the session is read', async () => {
    mockFlag.mockReturnValue(false)
    await expect(Page()).rejects.toThrow('NEXT_NOT_FOUND')
    expect(notFound).toHaveBeenCalled()
    expect(requireTenant).not.toHaveBeenCalled()
    expect(panelProps).toEqual([])
  })

  test('with the switch on and the role, the panel gets exactly the signals this role may read', async () => {
    mockFlag.mockReturnValue(true)
    mockTenant.mockResolvedValue(tenantWith(role))
    render(await Page())
    expect(panelProps).toEqual([{ signals, role }])
  })

  test('with the switch on and another role the page redirects to unauthorized', async () => {
    mockFlag.mockReturnValue(true)
    mockTenant.mockResolvedValue(tenantWith('farmer'))
    await expect(Page()).rejects.toThrow('NEXT_REDIRECT')
    expect(redirect).toHaveBeenCalledWith('/unauthorized')
    expect(panelProps).toEqual([])
  })
})
