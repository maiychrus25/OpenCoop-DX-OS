// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers
//
// Workspace-only: when the Vitality source cannot be read, the frame cell of an officer or accountant dashboard says so (never
// "not in this version"), and the page says it once. With the hub off the manager's Vitality panel still mounts.

import React from 'react'
import { render, screen, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import type { HpdiMiniStateView } from '@/application/hpdi/hpdi-mini-views'
import { CoreDashboard } from '@/components/features/core-dashboard/CoreDashboard'
import type { VitalityUnavailable } from '@/domain/vitality/organization-vitality'

jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }) }))
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }))
jest.mock('@/components/features/dashboard/NoticesAndWeather', () => ({ NoticesAndWeather: () => null }))
jest.mock('@/components/features/action-hub/ActionHubPanel', () => ({ ActionHubPanel: () => <p>hub</p> }))

const VITALITY_TITLE = 'Sức sống số (Vitality)'
const UNREADABLE = 'Không đọc được dữ liệu sức sống tổ chức'
const unavailable: VitalityUnavailable = { unavailable: true, reason: 'source_error' }
const notAssessed = { role: 'manager', canStart: true, canSubmit: false, canExport: false, draft: null, latest: null, full: { available: false, catalogMethodId: 'dti-axis-agri@0.1.0', reasonVi: '' } } as unknown as HpdiMiniStateView
const props = { userName: 'An', htxName: 'HTX', cards: [] }

describe('the Vitality cell of the frame when the source cannot be read', () => {
  test.each(['officer', 'accountant'] as const)('%s: the cell says it could not be read, and the page says it once', (role) => {
    render(<CoreDashboard role={role} {...props} hpdiMini={notAssessed} actionHubOn vitalityData={unavailable} />)
    const cell = screen.getByRole('region', { name: VITALITY_TITLE })
    expect(within(cell).getByText(UNREADABLE)).toBeInTheDocument()
    expect(screen.queryByText('Chưa có ở bản này.')).not.toBeInTheDocument()
    expect(screen.getAllByText(/Không đọc được dữ liệu/)).toHaveLength(1)
  })

  test('officer without the frame: the pulse bar still says it could not be read', () => {
    render(<CoreDashboard role="officer" {...props} vitalityData={unavailable} />)
    expect(screen.getAllByText(/Không đọc được dữ liệu/)).toHaveLength(1)
  })

  test('manager with the hub off: the Vitality panel mounts', () => {
    render(<CoreDashboard role="manager" {...props} vitalityData={unavailable} />)
    expect(screen.getByText(UNREADABLE)).toBeInTheDocument()
  })
})
