// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// The legacy tea source (PrismaHpdiSource) reads these models and raw SQL; the HPDI-Mini loader must read none of them.
// hpdi-data is NOT mocked here, so the real legacy source runs on the tea branch and proves the watch sees calls.
import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import { auth } from '@/auth'
import { requireTenant } from '@/lib/api/tenant'
import { loadHpdiMiniCard } from '@/lib/board/hpdi-mini-data'
import { prisma } from '@/infrastructure/db/prisma.client'
import ManagerDashboard from '@/app/manager/dashboard/page'

const LEGACY_SQL_MARKERS = ['fresh_leaf_tickets', 'journal_entries', 'telemetry.', 'agent_proposals', 'processing_batches']
// Workspace difference from Core (listed in docs/workspace-layer.md): the Workspace manager dashboard also reads Vitality, and one of its reads
// mentions `agent_proposals`: `defaultFindOpenDraft` in application/vitality/GenerateVitalityStrategyUseCase.ts, whose SQL is
// `SELECT ... FROM platform.strategy_plans sp WHERE ... EXISTS (SELECT 1 FROM platform.agent_proposals ...)`. It is run by
// GetOrganizationVitalityUseCase on the dashboard render. A raw read counts as "vitality" only if its SQL contains this column list, which only `defaultFindOpenDraft` has (`PrismaStrategyPlanRepository.draftExists` has the same FROM clause but is not a Vitality read);
// every other raw read stays "legacy". No mock is added: the real code path runs, and the exact number of Vitality reads is pinned.
const VITALITY_SQL_MARKER = 'sp.adopted_at, sp.run_id::text AS run_id'

jest.mock('next/navigation', () => ({ redirect: jest.fn(), useRouter: () => ({ refresh: jest.fn() }) }))
jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/infrastructure/db/prisma.client', () => {
  const model = () => ({ count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null), findUnique: jest.fn().mockResolvedValue(null) })
  const client: Record<string, unknown> = {
    journalEntry: model(),
    freshLeafTicket: model(),
    household: model(),
    processingBatch: model(),
    htxProfile: model(),
    $queryRaw: jest.fn().mockResolvedValue([]),
    $queryRawUnsafe: jest.fn().mockResolvedValue([]),
  }
  client.$transaction = jest.fn(async (fn: (tx: unknown) => unknown) => fn(client))
  return { prisma: client }
})
jest.mock('@/infrastructure/db/repositories/PrismaHtxProfileRepository', () => ({ PrismaHtxProfileRepository: jest.fn() }))
jest.mock('@/infrastructure/db/repositories/prisma-installed-app-repository', () => ({ PrismaInstalledAppRepository: jest.fn().mockImplementation(() => ({ isEnabledFor: jest.fn().mockResolvedValue(false) })) }))
let mockEnabledPacks: string[] = []
jest.mock('@/application/useCases/GetHtxProfileUseCase', () => ({
  GetHtxProfileUseCase: jest.fn().mockImplementation(() => ({ execute: jest.fn().mockImplementation(async () => ({ id: 'profile-1', name: 'HTX Core', enabledPacks: mockEnabledPacks })) })),
}))
jest.mock('@/lib/board/director-board-data', () => ({ loadDirectorBoard: jest.fn().mockResolvedValue({}) }))
jest.mock('@/components/features/board/DirectorBoardView', () => ({ DirectorBoardView: () => <div data-testid="director-board" /> }))
jest.mock('@/lib/apps/dashboard-loader', () => ({ loadDashboardCards: jest.fn().mockResolvedValue([]) }))
jest.mock('@/components/features/dashboard/NoticesAndWeather', () => ({ NoticesAndWeather: () => null, RainAlert: () => null }))
jest.mock('@/components/features/dashboard/PendingJournals', () => ({ PendingJournals: () => null }))

const MINI_TITLE = 'Mức HPDI-Mini (tự đánh giá)'

/** Every model the legacy source reads, plus the raw SQL calls that mention the legacy tables. */
const legacyCalls = () => {
  const c = prisma as unknown as Record<string, Record<string, jest.Mock>>
  const counted = (c.$queryRaw as unknown as jest.Mock).mock.calls.filter(([strings]: [TemplateStringsArray]) => LEGACY_SQL_MARKERS.some(marker => strings.join(' ').includes(marker)))
  const vitalityCalls = counted.filter(([strings]: [TemplateStringsArray]) => strings.join(' ').includes(VITALITY_SQL_MARKER))
  const sqlCalls = counted.filter(call => !vitalityCalls.includes(call))
  return {
    'journalEntry.count': c.journalEntry.count.mock.calls.length,
    'freshLeafTicket.count': c.freshLeafTicket.count.mock.calls.length,
    'household.count': c.household.count.mock.calls.length,
    'processingBatch.count': c.processingBatch.count.mock.calls.length,
    'legacy $queryRaw': sqlCalls.length,
    'vitality $queryRaw': vitalityCalls.length,
  }
}
const clearWatch = () => {
  const c = prisma as unknown as Record<string, Record<string, jest.Mock>>
  for (const m of [c.journalEntry, c.freshLeafTicket, c.household, c.processingBatch]) for (const fn of Object.values(m)) fn.mockClear()
  ;(c.$queryRaw as unknown as jest.Mock).mockClear()
}

describe('the HPDI-Mini card reads none of the legacy tea source', () => {
  const previous = process.env.DXOS_HPDI_ASSESSMENT

  beforeEach(() => {
    jest.clearAllMocks()
    clearWatch()
    process.env.DXOS_HPDI_ASSESSMENT = '1'
    ;(auth as jest.Mock).mockResolvedValue({ user: { role: 'manager', name: 'Anh', id: 'u1' } })
    ;(requireTenant as jest.Mock).mockResolvedValue({ userId: 'u1', role: 'manager', htxCode: 'TC', htxProfileId: 'profile-1' })
  })

  afterEach(() => {
    if (previous === undefined) delete process.env.DXOS_HPDI_ASSESSMENT
    else process.env.DXOS_HPDI_ASSESSMENT = previous
  })

  it('case 1, no packs with the switch on: the card renders and no legacy model or SQL is called', async () => {
    mockEnabledPacks = []
    render(await ManagerDashboard())
    expect(screen.getByRole('region', { name: MINI_TITLE })).toBeInTheDocument()
    // The Vitality open-draft read (see VITALITY_SQL_MARKER) is the one raw read the page makes; a second one from anywhere fails here.
    expect(legacyCalls()).toEqual({ 'journalEntry.count': 0, 'freshLeafTicket.count': 0, 'household.count': 0, 'processingBatch.count': 0, 'legacy $queryRaw': 0, 'vitality $queryRaw': 1 })
  })

  it('case 2, tea with the switch on: the legacy source is called (the watch sees it), and the mini loader alone reads none of it', async () => {
    mockEnabledPacks = ['tea-core']
    render(await ManagerDashboard())
    expect(legacyCalls()['journalEntry.count']).toBeGreaterThan(0)
    expect(legacyCalls()['legacy $queryRaw']).toBeGreaterThan(0)
    clearWatch()
    await loadHpdiMiniCard('profile-1', 'u1', 'manager', new Date())
    expect(legacyCalls()).toEqual({ 'journalEntry.count': 0, 'freshLeafTicket.count': 0, 'household.count': 0, 'processingBatch.count': 0, 'legacy $queryRaw': 0, 'vitality $queryRaw': 0 })
  })
})
