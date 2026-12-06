// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import { Sidebar } from '@/components/layout/Sidebar/Sidebar'
import { BottomNav } from '@/components/layout/BottomNav/BottomNav'
import { toNavItems } from '@/lib/navigation/nav-items'
import { menuFor } from '@/lib/navigation/role-menus'

let mockPathname = '/x'
jest.mock('next/navigation', () => ({ usePathname: () => mockPathname }))
jest.mock('@/app/actions/signout-action', () => ({ signOutAction: jest.fn() }))

const ALL_SWITCHES = ['DXOS_CARE_TICKETS', 'DXOS_QUICK_NOTES', 'DXOS_ANOMALY_DRILLDOWN', 'DXOS_DX_JOURNEY', 'DXOS_WORKFLOW_RUNS']
const manager = () => toNavItems(menuFor('manager', ['tea-core'], ALL_SWITCHES))
const current = () => screen.getAllByRole('link').filter((a) => a.getAttribute('aria-current') === 'page').map((a) => a.textContent)

describe('the active menu item with the workflow-runs row next to Đề xuất AI', () => {
  test('on the workflow-runs page only the new row is current in the sidebar', () => {
    mockPathname = '/manager/ai/workflow-runs'
    render(<Sidebar navItems={manager()} onClose={() => {}} />)
    expect(current()).toEqual(['Lượt chạy workflow'])
  })

  test('on the AI proposals page only Đề xuất AI is current in the sidebar', () => {
    mockPathname = '/manager/ai'
    render(<Sidebar navItems={manager()} onClose={() => {}} />)
    expect(current()).toEqual(['Đề xuất AI'])
  })

  test('the bottom navigation marks only the most specific item, as the sidebar does', () => {
    mockPathname = '/manager/ai/workflow-runs'
    const items = [
      { label: 'Đề xuất AI', href: '/manager/ai', icon: <span /> },
      { label: 'Lượt chạy workflow', href: '/manager/ai/workflow-runs', icon: <span /> },
    ]
    render(<BottomNav navItems={items} />)
    expect(current()).toEqual(['Lượt chạy workflow'])
  })

  test('a farmer without a pack keeps the app item current on a book page the bottom navigation does not show', () => {
    mockPathname = '/farmer/apps/custom-books/b/1'
    const items = [
      ...toNavItems(menuFor('farmer', [])),
      { label: 'Sổ của HTX', href: '/farmer/apps/custom-books', icon: <span /> },
      { label: 'Sổ bản', href: '/farmer/apps/custom-books/b/1', icon: <span /> },
    ]
    render(<BottomNav navItems={items} />)
    expect(current()).toEqual(['Sổ của HTX'])
  })

  test('the bottom navigation on the AI page marks Đề xuất AI alone', () => {
    mockPathname = '/manager/ai'
    const items = [
      { label: 'Đề xuất AI', href: '/manager/ai', icon: <span /> },
      { label: 'Lượt chạy workflow', href: '/manager/ai/workflow-runs', icon: <span /> },
    ]
    render(<BottomNav navItems={items} />)
    expect(current()).toEqual(['Đề xuất AI'])
  })
})
