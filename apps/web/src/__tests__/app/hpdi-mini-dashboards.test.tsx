// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import { auth } from '@/auth'
import { loadHpdiMaturity } from '@/lib/board/hpdi-data'
import { loadHpdiMiniCard } from '@/lib/board/hpdi-mini-data'
import { loadDirectorBoard } from '@/lib/board/director-board-data'
import { PrismaHpdiSource } from '@/infrastructure/db/hpdi/PrismaHpdiSource'
import { prisma } from '@/infrastructure/db/prisma.client'
import type { HpdiMiniStateView } from '@/application/hpdi/hpdi-mini-views'
import { computeHpdiMaturity, type HpdiRawMetrics } from '@/domain/hpdi/hpdi-maturity'
import { HpdiMaturityCard } from '@/components/features/board/HpdiMaturityCard'
import ManagerDashboard from '@/app/manager/dashboard/page'

jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('next/navigation', () => ({ redirect: jest.fn() }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn().mockResolvedValue({ userId: 'u1', role: 'manager', htxCode: 'TC', htxProfileId: 'profile-1' }) }))
jest.mock('@/infrastructure/db/prisma.client', () => ({ prisma: { journalEntry: { findMany: jest.fn().mockResolvedValue([]) } } }))
jest.mock('@/infrastructure/db/repositories/PrismaHtxProfileRepository', () => ({ PrismaHtxProfileRepository: jest.fn() }))
jest.mock('@/infrastructure/db/repositories/prisma-installed-app-repository', () => ({ PrismaInstalledAppRepository: jest.fn().mockImplementation(() => ({ isEnabledFor: jest.fn().mockResolvedValue(false) })) }))
let mockEnabledPacks: string[] = ['tea-core']
jest.mock('@/application/useCases/GetHtxProfileUseCase', () => ({
  GetHtxProfileUseCase: jest.fn().mockImplementation(() => ({ execute: jest.fn().mockImplementation(async () => ({ id: 'profile-1', name: 'HTX Core', enabledPacks: mockEnabledPacks })) })),
}))
jest.mock('@/lib/board/director-board-data', () => ({ loadDirectorBoard: jest.fn().mockResolvedValue({}) }))
jest.mock('@/components/features/board/DirectorBoardView', () => ({ DirectorBoardView: () => <div data-testid="director-board" /> }))
jest.mock('@/lib/board/hpdi-data', () => ({ loadHpdiMaturity: jest.fn().mockResolvedValue(null) }))
jest.mock('@/lib/board/hpdi-mini-data', () => ({ loadHpdiMiniCard: jest.fn() }))
jest.mock('@/infrastructure/db/hpdi/PrismaHpdiSource', () => ({ PrismaHpdiSource: jest.fn() }))
jest.mock('@/lib/apps/dashboard-loader', () => ({ loadDashboardCards: jest.fn().mockResolvedValue([]) }))
jest.mock('@/components/features/dashboard/NoticesAndWeather', () => ({ NoticesAndWeather: () => null, RainAlert: () => null }))
jest.mock('@/components/features/dashboard/PendingJournals', () => ({ PendingJournals: () => null }))

const notAssessed: HpdiMiniStateView = { role: 'manager', canStart: true, canSubmit: false, canExport: false, draft: null, latest: null, full: { available: false, catalogMethodId: 'dti-axis-agri@0.1.0', reasonVi: '' } }
const MINI_TITLE = 'Mức HPDI-Mini (tự đánh giá)'
const LEGACY_TEA_TITLE = 'Chỉ số vận hành chè (H-P-D-I)'
const LEGACY_TITLE = 'Mức trưởng thành H-P-D-I'

describe('HPDI-Mini on the manager dashboard', () => {
  const previous = process.env.DXOS_HPDI_ASSESSMENT

  beforeEach(() => {
    jest.clearAllMocks()
    mockEnabledPacks = ['tea-core']
    ;(auth as jest.Mock).mockResolvedValue({ user: { role: 'manager', name: 'Anh', id: 'u1' } })
    ;(loadHpdiMiniCard as jest.Mock).mockResolvedValue(notAssessed)
  })

  afterEach(() => {
    if (previous === undefined) delete process.env.DXOS_HPDI_ASSESSMENT
    else process.env.DXOS_HPDI_ASSESSMENT = previous
  })

  it('switch on, a cooperative without packs: the mini card renders and the tea loader is never called', async () => {
    process.env.DXOS_HPDI_ASSESSMENT = '1'
    mockEnabledPacks = []
    render(await ManagerDashboard())
    expect(screen.getByRole('region', { name: MINI_TITLE })).toBeInTheDocument()
    expect(loadHpdiMiniCard).toHaveBeenCalledWith('profile-1', 'u1', 'manager', expect.any(Date))
    expect(loadHpdiMaturity).not.toHaveBeenCalled()
    expect(PrismaHpdiSource).not.toHaveBeenCalled()
    expect(prisma.journalEntry.findMany).not.toHaveBeenCalled()
  })

  it('switch on, a tea cooperative: the legacy card and the mini card are two regions with two names', async () => {
    process.env.DXOS_HPDI_ASSESSMENT = '1'
    render(await ManagerDashboard())
    expect(screen.getByRole('region', { name: LEGACY_TEA_TITLE })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: MINI_TITLE })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: LEGACY_TITLE })).not.toBeInTheDocument()
    expect(loadDirectorBoard).toHaveBeenCalled()
  })

  it('switch off, a tea cooperative: the mini loader is never called and the legacy card keeps its heading', async () => {
    delete process.env.DXOS_HPDI_ASSESSMENT
    render(await ManagerDashboard())
    expect(loadHpdiMiniCard).not.toHaveBeenCalled()
    expect(screen.getByRole('region', { name: LEGACY_TITLE })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: MINI_TITLE })).not.toBeInTheDocument()
  })
})

describe('the legacy tea card with its switch on', () => {
  const empty: HpdiRawMetrics = {
    journalTotal: 0, journalReviewed: 0, ticketTotal: 0, tickets30d: 0, tickets30dValid: 0, tickets30dWithCycle: 0,
    householdTotal: 0, householdLinked: 0, batchesFinished30d: 0, batchesInBand30d: 0, aiSample: 0, aiMatched: 0,
    phiPassed30d: 0, phiTickets30d: 0, sensorParcels: 0, sensorParcelsFresh24h: 0, proposalsDecided30d: 0, proposalsApproved30d: 0,
  }

  it('says it is the tea figures, not HPDI-Mini, only when named so', () => {
    const hpdi = computeHpdiMaturity(empty)
    const { unmount } = render(<HpdiMaturityCard hpdi={hpdi} legacyNamed />)
    expect(screen.getByRole('region', { name: LEGACY_TEA_TITLE })).toBeInTheDocument()
    expect(screen.getByText('Tính từ nghiệp vụ chè, không phải HPDI-Mini')).toBeInTheDocument()
    unmount()
    render(<HpdiMaturityCard hpdi={hpdi} />)
    expect(screen.getByRole('region', { name: LEGACY_TITLE })).toBeInTheDocument()
    expect(screen.queryByText('Tính từ nghiệp vụ chè, không phải HPDI-Mini')).not.toBeInTheDocument()
  })
})
