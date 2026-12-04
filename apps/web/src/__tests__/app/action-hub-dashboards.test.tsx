// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import { auth } from '@/auth'
import { requireTenant } from '@/lib/api/tenant'
import { prisma } from '@/infrastructure/db/prisma.client'
import { GetHtxProfileUseCase } from '@/application/useCases/GetHtxProfileUseCase'
import { loadDirectorBoard } from '@/lib/board/director-board-data'
import { loadOverview } from '@/app/officer/dashboard/overview-query'
import { loadDashboardCards } from '@/lib/apps/dashboard-loader'
import { loadHpdiMiniCard } from '@/lib/board/hpdi-mini-data'
import type { DirectorBoard } from '@/domain/board/views'
import type { HpdiMiniStateView } from '@/application/hpdi/hpdi-mini-views'
import ManagerDashboard from '@/app/manager/dashboard/page'
import OfficerDashboard from '@/app/officer/dashboard/page'
import AccountantDashboard from '@/app/accountant/dashboard/page'

jest.mock('next/navigation', () => ({ redirect: jest.fn(() => { throw new Error('redirect') }), useRouter: () => ({ refresh: jest.fn() }) }))
jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/infrastructure/db/prisma.client', () => ({
  prisma: {
    htxProfile: { findUnique: jest.fn() },
    household: { findFirst: jest.fn() },
    journalEntry: { findMany: jest.fn(), count: jest.fn() },
    journalActivity: { findMany: jest.fn() },
    weatherCache: { findFirst: jest.fn() },
    parcelCropCycle: { findMany: jest.fn() },
  },
}))
jest.mock('@/infrastructure/db/repositories/PrismaHtxProfileRepository', () => ({ PrismaHtxProfileRepository: jest.fn() }))
jest.mock('@/application/useCases/GetHtxProfileUseCase', () => ({ GetHtxProfileUseCase: jest.fn() }))
jest.mock('@/infrastructure/db/repositories/prisma-installed-app-repository', () => ({
  PrismaInstalledAppRepository: jest.fn().mockImplementation(() => ({ isEnabledFor: async () => false })),
}))
jest.mock('@/lib/board/director-board-data', () => ({ loadDirectorBoard: jest.fn() }))
jest.mock('@/lib/board/hpdi-data', () => ({ loadHpdiMaturity: jest.fn().mockResolvedValue(null) }))
jest.mock('@/lib/board/hpdi-mini-data', () => ({ loadHpdiMiniCard: jest.fn() }))
jest.mock('@/app/officer/dashboard/overview-query', () => ({ loadOverview: jest.fn() }))
jest.mock('@/lib/apps/dashboard-loader', () => ({ loadDashboardCards: jest.fn() }))
jest.mock('@/infrastructure/db/vitality/vitality-services', () => ({
  loadOrganizationVitality: jest.fn().mockResolvedValue({ unavailable: true, reason: 'source_error' }),
}))
jest.mock('@/components/features/action-hub/ActionHubPanel', () => ({ ActionHubPanel: ({ kpiRow }: { kpiRow?: boolean }) => <p data-testid="action-hub-panel" data-kpi-row={String(kpiRow ?? false)}>hub</p> }))
jest.mock('@/components/features/dashboard/NoticesAndWeather', () => ({
  NoticesAndWeather: ({ role }: { role?: string }) => <p>notices and weather for {role ?? 'manager'}</p>,
  RainAlert: () => null,
}))
jest.mock('@/components/features/dashboard/PendingJournals', () => ({ PendingJournals: () => null }))
jest.mock('@/components/features/farmer-web/WeatherHero', () => ({ WeatherHero: ({ title }: { title: string }) => <h1>{title}</h1> }))
jest.mock('@/components/features/weighing/LeafPriceCard', () => ({ LeafPriceCard: () => <p>leaf prices</p> }))

const TEA = ['tea-core']
const board: DirectorBoard = {
  today: '2026-12-04',
  leaf: { net_kg: 95, amount_vnd: '1235000', tickets: 1, yesterday_net_kg: 0 },
  prices: { published: false, grades: [] },
  payable: { unpaid_lines_vnd: '0', unsettled_leaf_vnd: '1235000', unsettled_advances_vnd: '0', total_vnd: '1235000' },
  dry_stock: null,
  receivables: null,
  alerts: [],
}
const overview = { total: 0, page: 1, pageCount: 1, entries: [], pendingEntries: [], households: [], diseases: [], pendingDiseases: [], cycles: [], activities: [], monthlyEntries: [], approvedEntries: [], htx: { name: 'HTX chè', address: 'Vùng chè' } }
const notAssessed = { role: 'manager', canStart: true, canSubmit: false, canExport: false, draft: null, latest: null, full: { available: false, catalogMethodId: 'dti-axis-agri@0.1.0', reasonVi: '' } } as unknown as HpdiMiniStateView
const MINI_TITLE = 'Mức HPDI-Mini (tự đánh giá)'
const VITALITY_TITLE = 'Sức sống số (Vitality)'
const HUB = 'action-hub-panel'

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>
const seedProfile = (enabledPacks: string[]) =>
  (GetHtxProfileUseCase as jest.Mock).mockImplementation(() => ({ execute: jest.fn().mockResolvedValue({ id: 'p1', name: 'HTX chè', season_label: null, enabledPacks }) }))
const tenant = (role: string, packs: string[]) =>
  (requireTenant as jest.Mock).mockResolvedValue({ userId: 'u1', role, htxCode: 'ST', htxProfileId: 'p1', enabledPacks: packs })

beforeEach(() => {
  jest.clearAllMocks()
  ;(loadDirectorBoard as jest.Mock).mockResolvedValue(board)
  ;(loadOverview as jest.Mock).mockResolvedValue(overview)
  ;(loadDashboardCards as jest.Mock).mockResolvedValue([])
  ;(loadHpdiMiniCard as jest.Mock).mockResolvedValue(notAssessed)
  db.journalEntry.findMany.mockResolvedValue([])
  db.journalEntry.count.mockResolvedValue(0)
  db.journalActivity.findMany.mockResolvedValue([])
  db.parcelCropCycle.findMany.mockResolvedValue([])
  db.weatherCache.findFirst.mockResolvedValue(null)
  db.household.findFirst.mockResolvedValue({ id: 'hh1', parcels: [] })
  db.htxProfile.findUnique.mockResolvedValue({ name: 'HTX chè', address: 'Vùng chè' })
})

afterEach(() => {
  delete process.env.DXOS_ACTION_HUB
  delete process.env.DXOS_HPDI_ASSESSMENT
})

const setFlags = ({ hub, hpdi }: { hub: boolean; hpdi: boolean }) => {
  if (hub) process.env.DXOS_ACTION_HUB = '1'
  else delete process.env.DXOS_ACTION_HUB
  if (hpdi) process.env.DXOS_HPDI_ASSESSMENT = '1'
  else delete process.env.DXOS_HPDI_ASSESSMENT
}

describe('manager dashboard, tea cooperative', () => {
  beforeEach(() => {
    (auth as jest.Mock).mockResolvedValue({ user: { id: 'u1', role: 'manager', name: 'Lan', htxCode: 'ST' } })
    tenant('manager', TEA)
    seedProfile(TEA)
  })

  test('switch off: no hub, and the HPDI-Mini card is mounted as before, beside Workspace Vitality panel', async () => {
    setFlags({ hub: false, hpdi: true })
    render(await ManagerDashboard())
    expect(screen.queryByTestId(HUB)).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Bảng điều hành HTX')
    expect(screen.getByRole('heading', { level: 2, name: /^Chào buổi (sáng|chiều|tối), Lan$/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Giá chè thế giới/ })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: MINI_TITLE })).toBeInTheDocument()
    expect(screen.getByTestId('vitality-strategy-unavailable')).toBeInTheDocument()
  })

  test('switch on: the hub comes before the board and the HPDI-Mini card sits beside the Workspace Vitality panel', async () => {
    setFlags({ hub: true, hpdi: true })
    render(await ManagerDashboard())
    const hub = screen.getByTestId(HUB)
    const mini = screen.getByRole('region', { name: MINI_TITLE })
    expect(screen.getByRole('heading', { level: 2, name: /^Chào buổi (sáng|chiều|tối), Lan$/ }).compareDocumentPosition(hub) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(hub.compareDocumentPosition(mini) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole('region', { name: VITALITY_TITLE })).toBeInTheDocument()
    expect(screen.getByTestId('vitality-strategy-unavailable')).toBeInTheDocument()
  })
})

describe('officer dashboard, tea cooperative', () => {
  beforeEach(() => {
    (auth as jest.Mock).mockResolvedValue({ user: { id: 'u1', role: 'officer', name: 'Minh', htxCode: 'ST' } })
    tenant('officer', TEA)
  })

  test('switch off: no hub and no Vitality slot', async () => {
    setFlags({ hub: false, hpdi: true })
    render(await OfficerDashboard({}))
    expect(screen.queryByTestId(HUB)).not.toBeInTheDocument()
    expect(screen.getAllByText(/Bản đồ vùng chè/).length).toBeGreaterThan(0)
    expect(screen.getByRole('region', { name: MINI_TITLE })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: VITALITY_TITLE })).not.toBeInTheDocument()
  })

  test('switch on: the hub comes after the page heading and before the HPDI-Mini frame', async () => {
    setFlags({ hub: true, hpdi: true })
    render(await OfficerDashboard({}))
    const h1 = screen.getByRole('heading', { level: 1 })
    const hub = screen.getByTestId(HUB)
    expect(h1.compareDocumentPosition(hub) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(hub.compareDocumentPosition(screen.getByRole('region', { name: MINI_TITLE })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole('region', { name: VITALITY_TITLE })).toBeInTheDocument()
  })
})

describe('accountant dashboard, tea cooperative', () => {
  beforeEach(() => {
    (auth as jest.Mock).mockResolvedValue({ user: { id: 'u1', role: 'accountant', name: 'Hoa', htxCode: 'ST' } })
    tenant('accountant', TEA)
    seedProfile(TEA)
  })

  test('switch off: no hub and no Vitality slot', async () => {
    setFlags({ hub: false, hpdi: true })
    render(await AccountantDashboard())
    expect(screen.queryByTestId(HUB)).not.toBeInTheDocument()
    expect(screen.getAllByText(/Búp thu hôm nay/).length).toBeGreaterThan(0)
    expect(screen.getByRole('region', { name: MINI_TITLE })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: VITALITY_TITLE })).not.toBeInTheDocument()
  })

  test('switch on: the hub is mounted, the Vitality slot too', async () => {
    setFlags({ hub: true, hpdi: true })
    render(await AccountantDashboard())
    expect(screen.getByRole('heading', { level: 1 }).compareDocumentPosition(screen.getByTestId(HUB)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole('region', { name: VITALITY_TITLE })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: MINI_TITLE })).toBeInTheDocument()
  })
})

describe('manager dashboard, cooperative without a pack (zero-app)', () => {
  beforeEach(() => {
    (auth as jest.Mock).mockResolvedValue({ user: { id: 'u1', role: 'manager', name: 'Lan', htxCode: 'ST' } })
    tenant('manager', [])
    seedProfile([])
    ;(loadDashboardCards as jest.Mock).mockResolvedValue([])
  })

  test('switch off: no hub, the HPDI-Mini card as before, and no tea query', async () => {
    setFlags({ hub: false, hpdi: true })
    render(await ManagerDashboard())
    expect(screen.queryByTestId(HUB)).not.toBeInTheDocument()
    expect(screen.getByText('notices and weather for manager')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: MINI_TITLE })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: VITALITY_TITLE })).not.toBeInTheDocument()
    expect(loadDirectorBoard).not.toHaveBeenCalled()
  })

  test('switch on: the hub and the HPDI-Mini and Vitality frame, and still no tea query', async () => {
    setFlags({ hub: true, hpdi: true })
    render(await ManagerDashboard())
    expect(screen.getByRole('heading', { level: 1 }).compareDocumentPosition(screen.getByTestId(HUB)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole('region', { name: MINI_TITLE })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: VITALITY_TITLE })).toBeInTheDocument()
    expect(loadDirectorBoard).not.toHaveBeenCalled()
  })
})

describe('officer dashboard, cooperative without a pack (zero-app)', () => {
  beforeEach(() => {
    (auth as jest.Mock).mockResolvedValue({ user: { id: 'u1', role: 'officer', name: 'Minh', htxCode: 'ST' } })
    tenant('officer', [])
  })

  test('switch off: no hub, the HPDI-Mini card and the neutral page as before', async () => {
    setFlags({ hub: false, hpdi: true })
    render(await OfficerDashboard({}))
    expect(screen.queryByTestId(HUB)).not.toBeInTheDocument()
    expect(screen.getByText('notices and weather for officer')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: MINI_TITLE })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: VITALITY_TITLE })).not.toBeInTheDocument()
    expect(loadOverview).not.toHaveBeenCalled()
  })

  test('switch on: the hub after the page heading, the frame beside it, and no tea query', async () => {
    setFlags({ hub: true, hpdi: true })
    render(await OfficerDashboard({}))
    expect(screen.getByRole('heading', { level: 1 }).compareDocumentPosition(screen.getByTestId(HUB)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole('region', { name: MINI_TITLE })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: VITALITY_TITLE })).toBeInTheDocument()
    expect(loadOverview).not.toHaveBeenCalled()
  })
})

describe('accountant dashboard, cooperative without a pack (zero-app)', () => {
  beforeEach(() => {
    (auth as jest.Mock).mockResolvedValue({ user: { id: 'u1', role: 'accountant', name: 'Hoa', htxCode: 'ST' } })
    tenant('accountant', [])
    seedProfile([])
  })

  test('switch off: no hub, the HPDI-Mini card and the neutral page as before', async () => {
    setFlags({ hub: false, hpdi: true })
    render(await AccountantDashboard())
    expect(screen.queryByTestId(HUB)).not.toBeInTheDocument()
    expect(screen.getByText('notices and weather for accountant')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: MINI_TITLE })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: VITALITY_TITLE })).not.toBeInTheDocument()
    expect(loadDirectorBoard).not.toHaveBeenCalled()
  })

  test('switch on: the hub after the page heading, the frame beside it, and no tea query', async () => {
    setFlags({ hub: true, hpdi: true })
    render(await AccountantDashboard())
    expect(screen.getByRole('heading', { level: 1 }).compareDocumentPosition(screen.getByTestId(HUB)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole('region', { name: MINI_TITLE })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: VITALITY_TITLE })).toBeInTheDocument()
    expect(loadDirectorBoard).not.toHaveBeenCalled()
  })
})

describe('the KPI row of the loading skeleton, by page', () => {
  const setup = (role: string, packs: string[]) => {
    (auth as jest.Mock).mockResolvedValue({ user: { id: 'u1', role, name: 'Ai', htxCode: 'ST' } })
    tenant(role, packs)
    seedProfile(packs)
    setFlags({ hub: true, hpdi: false })
  }

  test('manager and accountant cooperatives with a tea pack draw the KPI row', async () => {
    setup('manager', TEA)
    const manager = render(await ManagerDashboard())
    expect(screen.getByTestId(HUB)).toHaveAttribute('data-kpi-row', 'true')
    manager.unmount()
    setup('accountant', TEA)
    render(await AccountantDashboard())
    expect(screen.getByTestId(HUB)).toHaveAttribute('data-kpi-row', 'true')
  })

  test('the officer page and the zero-app pages do not draw it', async () => {
    setup('officer', TEA)
    const officer = render(await OfficerDashboard({}))
    expect(screen.getByTestId(HUB)).toHaveAttribute('data-kpi-row', 'false')
    officer.unmount()
    setup('manager', [])
    const manager = render(await ManagerDashboard())
    expect(screen.getByTestId(HUB)).toHaveAttribute('data-kpi-row', 'false')
    manager.unmount()
    setup('officer', [])
    const officerNeutral = render(await OfficerDashboard({}))
    expect(screen.getByTestId(HUB)).toHaveAttribute('data-kpi-row', 'false')
    officerNeutral.unmount()
    setup('accountant', [])
    render(await AccountantDashboard())
    expect(screen.getByTestId(HUB)).toHaveAttribute('data-kpi-row', 'false')
  })
})

