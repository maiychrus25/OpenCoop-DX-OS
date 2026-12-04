// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import { auth } from '@/auth'
import { requireTenant } from '@/lib/api/tenant'
import { loadDirectorBoard } from '@/lib/board/director-board-data'
import { loadHpdiMiniCard } from '@/lib/board/hpdi-mini-data'
import { loadDashboardCards } from '@/lib/apps/dashboard-loader'
import type { HpdiMiniStateView } from '@/application/hpdi/hpdi-mini-views'
import OfficerDashboard from '@/app/officer/dashboard/page'
import AccountantDashboard from '@/app/accountant/dashboard/page'

jest.mock('next/navigation', () => ({ redirect: jest.fn(() => { throw new Error('redirect') }), useRouter: () => ({ refresh: jest.fn() }) }))
jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/infrastructure/db/prisma.client', () => ({ prisma: { htxProfile: { findUnique: jest.fn().mockResolvedValue({ name: 'HTX Tôm Sú' }) } } }))
jest.mock('@/infrastructure/db/repositories/PrismaHtxProfileRepository', () => ({ PrismaHtxProfileRepository: jest.fn() }))
let mockEnabledPacks: string[] = ['tea-core']
jest.mock('@/application/useCases/GetHtxProfileUseCase', () => ({
  GetHtxProfileUseCase: jest.fn().mockImplementation(() => ({ execute: jest.fn().mockImplementation(async () => ({ id: 'p1', name: 'HTX Tôm Sú', season_label: null, enabledPacks: mockEnabledPacks })) })),
}))
jest.mock('@/lib/board/director-board-data', () => ({ loadDirectorBoard: jest.fn().mockResolvedValue({}) }))
jest.mock('@/components/features/board/DirectorBoardView', () => ({ DirectorBoardView: () => <div data-testid="director-board" /> }))
jest.mock('@/app/officer/dashboard/overview-query', () => ({
  loadOverview: jest.fn().mockResolvedValue({ total: 0, page: 1, pageCount: 1, entries: [], pendingEntries: [], households: [], diseases: [], pendingDiseases: [], cycles: [], activities: [], monthlyEntries: [], approvedEntries: [], htx: { name: 'HTX chè', address: 'Vùng chè' } }),
}))
jest.mock('@/lib/apps/dashboard-loader', () => ({ loadDashboardCards: jest.fn().mockResolvedValue([]) }))
jest.mock('@/lib/board/hpdi-mini-data', () => ({ loadHpdiMiniCard: jest.fn() }))
jest.mock('@/components/features/dashboard/NoticesAndWeather', () => ({ NoticesAndWeather: () => null, RainAlert: () => null }))
jest.mock('@/components/features/farmer-web/WeatherHero', () => ({ WeatherHero: () => null }))

const MINI_TITLE = 'Mức HPDI-Mini (tự đánh giá)'
const notAssessed = (role: 'officer' | 'accountant'): HpdiMiniStateView => ({ role, canStart: false, canSubmit: false, canExport: false, draft: null, latest: null, full: { available: false, catalogMethodId: 'dti-axis-agri@0.1.0', reasonVi: '' } })

const cases = [
  { role: 'officer' as const, page: () => OfficerDashboard({}), setPacks: (packs: string[]) => { mockEnabledPacks = packs; (requireTenant as jest.Mock).mockResolvedValue({ userId: 'u1', role: 'officer', htxCode: 'ST', htxProfileId: 'p1', enabledPacks: packs }) } },
  { role: 'accountant' as const, page: () => AccountantDashboard(), setPacks: (packs: string[]) => { mockEnabledPacks = packs } },
]

describe.each(cases)('HPDI-Mini on the $role dashboard', ({ role, page, setPacks }) => {
  const previous = process.env.DXOS_HPDI_ASSESSMENT

  beforeEach(() => {
    jest.clearAllMocks()
    ;(auth as jest.Mock).mockResolvedValue({ user: { id: 'u1', role, name: 'Lan', htxCode: 'ST' } })
    ;(loadHpdiMiniCard as jest.Mock).mockResolvedValue(notAssessed(role))
    ;(loadDashboardCards as jest.Mock).mockResolvedValue([])
    ;(loadDirectorBoard as jest.Mock).mockResolvedValue({})
  })

  afterEach(() => {
    if (previous === undefined) delete process.env.DXOS_HPDI_ASSESSMENT
    else process.env.DXOS_HPDI_ASSESSMENT = previous
  })

  it('switch off, a tea cooperative: the mini loader is not called and the mini region is absent', async () => {
    delete process.env.DXOS_HPDI_ASSESSMENT
    setPacks(['tea-core'])
    render(await page())
    expect(loadHpdiMiniCard).not.toHaveBeenCalled()
    expect(screen.queryByRole('region', { name: MINI_TITLE })).not.toBeInTheDocument()
  })

  it('switch on, a tea cooperative: the mini region is rendered', async () => {
    process.env.DXOS_HPDI_ASSESSMENT = '1'
    setPacks(['tea-core'])
    render(await page())
    expect(loadHpdiMiniCard).toHaveBeenCalledWith('p1', 'u1', role, expect.any(Date))
    expect(screen.getByRole('region', { name: MINI_TITLE })).toBeInTheDocument()
  })

  it('switch off, a cooperative without packs: the mini loader is not called and the mini region is absent', async () => {
    delete process.env.DXOS_HPDI_ASSESSMENT
    setPacks([])
    render(await page())
    expect(loadHpdiMiniCard).not.toHaveBeenCalled()
    expect(screen.queryByRole('region', { name: MINI_TITLE })).not.toBeInTheDocument()
  })

  it('switch on, a cooperative without packs: the mini region is rendered', async () => {
    process.env.DXOS_HPDI_ASSESSMENT = '1'
    setPacks([])
    render(await page())
    expect(loadHpdiMiniCard).toHaveBeenCalledWith('p1', 'u1', role, expect.any(Date))
    expect(screen.getByRole('region', { name: MINI_TITLE })).toBeInTheDocument()
  })
})
