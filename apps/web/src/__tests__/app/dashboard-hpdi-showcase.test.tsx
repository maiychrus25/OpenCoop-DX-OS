// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import { auth } from '@/auth'
import { loadHpdiMaturity } from '@/lib/board/hpdi-data'
import { loadHpdiMiniCard } from '@/lib/board/hpdi-mini-data'
import { loadDirectorBoard } from '@/lib/board/director-board-data'
import type { HpdiMiniResultView, HpdiMiniStateView } from '@/application/hpdi/hpdi-mini-views'
import { HpdiMiniCard } from '@/components/features/assessment/HpdiMiniCard'
import ManagerDashboard from '@/app/manager/dashboard/page'

jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('next/navigation', () => ({ redirect: jest.fn(), useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }) }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn().mockResolvedValue({ userId: 'u1', role: 'manager', htxCode: 'TC', htxProfileId: 'profile-1' }) }))
jest.mock('@/infrastructure/db/prisma.client', () => ({ prisma: { journalEntry: { findMany: jest.fn().mockResolvedValue([]) } } }))
jest.mock('@/infrastructure/db/repositories/PrismaHtxProfileRepository', () => ({ PrismaHtxProfileRepository: jest.fn() }))
jest.mock('@/infrastructure/db/repositories/prisma-installed-app-repository', () => ({ PrismaInstalledAppRepository: jest.fn().mockImplementation(() => ({ isEnabledFor: jest.fn().mockResolvedValue(false) })) }))
jest.mock('@/application/useCases/GetHtxProfileUseCase', () => ({
  GetHtxProfileUseCase: jest.fn().mockImplementation(() => ({
    execute: jest.fn().mockResolvedValue({ id: 'profile-1', name: 'HTX Chè Tân Cương', enabledPacks: ['tea-core'] }),
  })),
}))
jest.mock('@/lib/board/director-board-data', () => ({ loadDirectorBoard: jest.fn().mockResolvedValue({}) }))
jest.mock('@/components/features/board/DirectorBoardView', () => ({ DirectorBoardView: () => <div data-testid="director-board" /> }))
jest.mock('@/lib/board/hpdi-data', () => ({ loadHpdiMaturity: jest.fn().mockResolvedValue(null) }))
jest.mock('@/lib/board/hpdi-mini-data', () => ({ loadHpdiMiniCard: jest.fn() }))
jest.mock('@/lib/apps/dashboard-loader', () => ({ loadDashboardCards: jest.fn().mockResolvedValue([]) }))
jest.mock('@/infrastructure/db/vitality/vitality-services', () => ({ loadOrganizationVitality: jest.fn().mockResolvedValue(null) }))
jest.mock('@/components/features/action-hub/ActionHubPanel', () => ({ ActionHubPanel: () => <div data-testid="action-hub-panel" /> }))
jest.mock('@/components/features/dashboard/NoticesAndWeather', () => ({ NoticesAndWeather: () => null, RainAlert: () => null }))
jest.mock('@/components/features/dashboard/PendingJournals', () => ({ PendingJournals: () => null }))

const freshResult: HpdiMiniResultView = {
  snapshotId: 'snap-1',
  assessedAt: '2026-12-05T03:00:00.000Z',
  methodId: 'hpdi-mini@1.0.0',
  formulaMethodId: 'hpdi-formula@1.0.0',
  labelVi: 'Mức HPDI-Mini (tự đánh giá)',
  warningVi: 'Tự đánh giá nhanh — không phải DTI/HPDI thực chứng',
  isOfficialScore: false,
  freshness: 'fresh',
  dataStatus: 'synthetic',
  scores: { H: 60, P: 20, D: 10, I: 10 },
  level: 2,
  radar: { axisMax: { H: 100, P: 30, D: 30, I: 30 }, radii: { H: 0.6, P: 20 / 30, D: 10 / 30, I: 10 / 30 } },
  source: { respondentRoles: ['manager'], respondentCount: 1 },
  coverage: { answeredRoles: 1, expectedRoles: 3 },
}

const miniState: HpdiMiniStateView = {
  role: 'manager',
  canStart: false,
  canSubmit: false,
  canExport: true,
  draft: null,
  latest: freshResult,
  full: { available: false, catalogMethodId: 'dti-axis-agri@0.1.0', reasonVi: '' },
}

const FORBIDDEN_LEVEL_NAMES = ['Khởi động', 'Xuất phát', 'Tăng tốc', 'Tối ưu', 'Tinh anh', 'Cấp độ DTI']
const FULL_LOCKED_VI = 'Đánh giá đầy đủ theo bộ chỉ số DTI: chưa mở vì bộ tiêu chí chưa được duyệt'
const SHOWCASE_NOTE_VI = 'Công thức chuẩn: hpdi-formula@1.0.0 · H = 100 − (P + D + I) · Đối chiếu đầy đủ 28 giải pháp QĐ 1567 ở thanh Studio 3 tầng phía trên.'

describe('Manager dashboard HPDI cleanup in Showcase mode', () => {
  const prevHpdi = process.env.DXOS_HPDI_ASSESSMENT
  const prevShowcase = process.env.DXOS_SHOWCASE_MODE
  const prevActionHub = process.env.DXOS_ACTION_HUB

  beforeEach(() => {
    jest.clearAllMocks()
    ;(auth as jest.Mock).mockResolvedValue({ user: { role: 'manager', name: 'Anh', id: 'u1' } })
    ;(loadHpdiMiniCard as jest.Mock).mockResolvedValue(miniState)
  })

  afterEach(() => {
    if (prevHpdi === undefined) delete process.env.DXOS_HPDI_ASSESSMENT
    else process.env.DXOS_HPDI_ASSESSMENT = prevHpdi
    if (prevShowcase === undefined) delete process.env.DXOS_SHOWCASE_MODE
    else process.env.DXOS_SHOWCASE_MODE = prevShowcase
    if (prevActionHub === undefined) delete process.env.DXOS_ACTION_HUB
    else process.env.DXOS_ACTION_HUB = prevActionHub
  })

  it('omits legacy tea HPDI card, places operations before #dashboard-hpdi, and shows Showcase formula note when HPDI-Mini and Showcase are on', async () => {
    process.env.DXOS_HPDI_ASSESSMENT = '1'
    process.env.DXOS_SHOWCASE_MODE = '1'
    process.env.DXOS_ACTION_HUB = '1'

    const { container } = render(await ManagerDashboard())

    expect(loadDirectorBoard).toHaveBeenCalled()
    expect(loadHpdiMaturity).not.toHaveBeenCalled()
    expect(screen.queryByRole('region', { name: 'Chỉ số vận hành chè (H-P-D-I)' })).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Mức trưởng thành H-P-D-I' })).not.toBeInTheDocument()

    expect(screen.getByRole('heading', { level: 2, name: 'Trục H–P–D–I & Sức sống số' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Mức HPDI-Mini (tự đánh giá)' })).toBeInTheDocument()

    const opsSection = container.querySelector('#dashboard-operations')
    const hpdiSection = container.querySelector('#dashboard-hpdi')
    expect(opsSection).toBeTruthy()
    expect(hpdiSection).toBeTruthy()
    expect(opsSection!.compareDocumentPosition(hpdiSection!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    expect(screen.getByText(SHOWCASE_NOTE_VI)).toBeInTheDocument()
    expect(screen.queryByText(FULL_LOCKED_VI)).not.toBeInTheDocument()
  })

  it('keeps legacy tea HPDI card and locked DTI note when DXOS_SHOWCASE_MODE is unset', async () => {
    process.env.DXOS_HPDI_ASSESSMENT = '1'
    delete process.env.DXOS_SHOWCASE_MODE
    process.env.DXOS_ACTION_HUB = '1'

    render(await ManagerDashboard())

    expect(loadHpdiMaturity).toHaveBeenCalled()
    expect(screen.getByRole('region', { name: 'Chỉ số vận hành chè (H-P-D-I)' })).toBeInTheDocument()
    expect(screen.getByText(FULL_LOCKED_VI)).toBeInTheDocument()
    expect(screen.queryByText(SHOWCASE_NOTE_VI)).not.toBeInTheDocument()
  })

  it('HpdiMiniCard with showcaseStudioOpen never prints /100 or forbidden DTI level names', () => {
    const { container } = render(<HpdiMiniCard state={miniState} showcaseStudioOpen />)
    expect(container.textContent).not.toMatch(/\/ ?100|trên 100/)
    expect(container.innerHTML).not.toMatch(/\/ ?100|trên 100/)
    for (const name of FORBIDDEN_LEVEL_NAMES) {
      expect(container.textContent).not.toContain(name)
    }
    expect(screen.getByText(SHOWCASE_NOTE_VI)).toBeInTheDocument()
  })
})
