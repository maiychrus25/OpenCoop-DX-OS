// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import ManagerDxJourneyPage from '@/app/manager/dx-journey/page'
import OfficerDxJourneyPage from '@/app/officer/dx-journey/page'
import AccountantDxJourneyPage from '@/app/accountant/dx-journey/page'
import { auth } from '@/auth'
import { requireTenant } from '@/lib/api/tenant'

jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => {
    throw new Error('NEXT_NOT_FOUND')
  }),
  redirect: jest.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`)
  }),
}))
// The panel is replaced here: the page tests check the role and the switch, not the screen.
jest.mock('@/components/features/dx-journey/DxJourneyPanel', () => ({
  DxJourneyPanel: ({ canRecord }: { canRecord: boolean }) => require('react').createElement('div', { 'data-testid': 'journey-panel', 'data-can-record': String(canRecord) }),
}))

const previous = process.env.DXOS_DX_JOURNEY

beforeEach(() => {
  jest.clearAllMocks()
  process.env.DXOS_DX_JOURNEY = '1'
  ;(requireTenant as jest.Mock).mockResolvedValue({ htxCode: 'HTX-A' })
})

afterAll(() => {
  if (previous === undefined) delete process.env.DXOS_DX_JOURNEY
  else process.env.DXOS_DX_JOURNEY = previous
})

const pages = [
  ['manager', ManagerDxJourneyPage, 'true'],
  ['officer', OfficerDxJourneyPage, 'false'],
  ['accountant', AccountantDxJourneyPage, 'false'],
] as const

describe.each(pages)('%s dx-journey page', (role, Page, canRecord) => {
  test('switch off answers 404 before the session is read', async () => {
    delete process.env.DXOS_DX_JOURNEY
    await expect(Page()).rejects.toThrow('NEXT_NOT_FOUND')
    expect(auth).not.toHaveBeenCalled()
    expect(requireTenant).not.toHaveBeenCalled()
  })

  test('switch on, the right role renders the panel; only a manager may record', async () => {
    ;(auth as jest.Mock).mockResolvedValue({ user: { id: 'u-1', role, htxCode: 'HTX-A' } })
    render(await Page())
    expect(screen.getByTestId('journey-panel')).toHaveAttribute('data-can-record', canRecord)
    expect(screen.getByRole('heading', { name: 'Hành trình chuyển đổi số' })).toBeInTheDocument()
  })

  test('switch on, another role is sent to the unauthorized page', async () => {
    ;(auth as jest.Mock).mockResolvedValue({ user: { id: 'u-1', role: 'farmer', htxCode: 'HTX-A' } })
    await expect(Page()).rejects.toThrow('REDIRECT:/unauthorized')
  })
})
