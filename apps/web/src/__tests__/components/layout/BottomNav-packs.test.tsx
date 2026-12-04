// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import { BottomNav } from '@/components/layout/BottomNav/BottomNav'
import { toNavItems } from '@/lib/navigation/nav-items'
import { menuFor, type Role } from '@/lib/navigation/role-menus'

jest.mock('next/navigation', () => ({ usePathname: () => '/x' }))

// What the bottom navigation showed before the menus moved: the first four entries of the pinned menu.
const TODAY: Record<Role, string[]> = {
  manager: ['Tổng quan', 'Lịch thu hái', 'Duyệt nhật ký', 'Vùng trồng'],
  officer: ['Tổng quan', 'Lịch thu hái', 'Bản đồ', 'Nông hộ'],
  farmer: ['Tổng quan', 'Lịch thu hái', 'Nhật ký', 'Sổ tiền'],
  accountant: ['Tổng quan', 'Bàn cân', 'Phiếu cân', 'Vật tư'],
}

describe('BottomNav', () => {
  test.each(Object.keys(TODAY) as Role[])('%s with tea-core shows the same four entries as before', (role) => {
    render(<BottomNav navItems={toNavItems(menuFor(role, ['tea-core']))} />)
    expect(screen.getAllByRole('link').map((a) => a.textContent)).toEqual(TODAY[role])
    expect(menuFor(role, ['tea-core']).slice(0, 4).some((entry) => entry.hidden)).toBe(false)
  })

  test('a farmer without the pack never sees the hidden account entry', () => {
    render(<BottomNav navItems={toNavItems(menuFor('farmer', []))} />)
    expect(screen.getAllByRole('link').map((a) => a.textContent)).toEqual(['Tổng quan', 'Bản tin', 'Thông báo'])
  })
})

describe('BottomNav with every menu switch on', () => {
  const ALL_SWITCHES = ['DXOS_CARE_TICKETS', 'DXOS_QUICK_NOTES', 'DXOS_ANOMALY_DRILLDOWN', 'DXOS_DX_JOURNEY', 'DXOS_WORKFLOW_RUNS']
  const linksFor = (role: Role, packs: string[], switchesOn: string[]) => {
    const { unmount } = render(<BottomNav navItems={toNavItems(menuFor(role, packs, switchesOn))} />)
    const labels = screen.getAllByRole('link').map((a) => a.textContent)
    unmount()
    return labels
  }

  test.each([[['tea-core']], [[]]])('shows the same first four entries as with every switch off (packs %j)', (packs) => {
    for (const role of Object.keys(TODAY) as Role[]) {
      expect(linksFor(role, packs, ALL_SWITCHES)).toEqual(linksFor(role, packs, []))
    }
  })
})
