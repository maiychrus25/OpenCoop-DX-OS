// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import ManagerSopPage from '@/app/manager/tasks/sop/[sopId]/page'
import OfficerSopPage from '@/app/officer/tasks/sop/[sopId]/page'
import AccountantSopPage from '@/app/accountant/tasks/sop/[sopId]/page'
import { auth } from '@/auth'
import { requireTenant } from '@/lib/api/tenant'

// next/navigation's notFound and redirect throw; the test reads which one ran.
jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => {
    throw new Error('NOT_FOUND')
  }),
  redirect: jest.fn((to: string) => {
    throw new Error(`REDIRECT ${to}`)
  }),
}))
jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))

const SWITCH = 'DXOS_SOP_LINK'
const SOP_ID = 'SOP-WEIGHING-RECEIPT'
// Exists in the playbook, but no pilot step links to it: the page must not serve it.
const UNLINKED_SOP_ID = 'SOP-LOT-TRACEABILITY-QR'
const SOP_TITLE = 'Quy trình cân búp tươi và lập phiếu thu mua'
const FEEDBACK_PROMPT = 'Bạn mất bao lâu để lập xong 1 phiếu cân mẫu'
const BANNER = 'Quy trình mẫu (dữ liệu minh hoạ). Chưa phải quy trình chính thức của hợp tác xã.'
const session = (role: string) => ({ user: { id: 'u1', role, name: 'Người dùng' } })

const pages = [
  { role: 'manager', Page: ManagerSopPage },
  { role: 'officer', Page: OfficerSopPage },
  { role: 'accountant', Page: AccountantSopPage },
] as const

const params = (sopId: string) => ({ params: { sopId } })

beforeEach(() => {
  jest.clearAllMocks()
  ;(requireTenant as jest.Mock).mockResolvedValue({ userId: 'u1', role: 'manager', htxCode: 'HTX', htxProfileId: 'htx' })
  process.env[SWITCH] = '1'
})

afterEach(() => {
  delete process.env[SWITCH]
})

describe.each(pages)('$role sample SOP page', ({ role, Page }) => {
  test('with the switch off it is not found before the session is read, for a linked and an unlinked SOP', async () => {
    delete process.env[SWITCH]
    await expect(Page(params(SOP_ID))).rejects.toThrow('NOT_FOUND')
    await expect(Page(params(UNLINKED_SOP_ID))).rejects.toThrow('NOT_FOUND')
    expect(auth).not.toHaveBeenCalled()
    expect(requireTenant).not.toHaveBeenCalled()
  })

  test('the switch accepts "true" and shows the page; any other value keeps it not found', async () => {
    ;(auth as jest.Mock).mockResolvedValue(session(role))
    process.env[SWITCH] = 'true'
    render(await Page(params(SOP_ID)))
    expect(screen.getByRole('heading', { level: 1, name: SOP_TITLE })).toBeInTheDocument()
    process.env[SWITCH] = 'yes'
    await expect(Page(params(SOP_ID))).rejects.toThrow('NOT_FOUND')
    expect(auth).toHaveBeenCalledTimes(1)
  })

  test('an existing SOP that no pilot step links to is not found, even when the switch is on', async () => {
    ;(auth as jest.Mock).mockResolvedValue(session(role))
    await expect(Page(params(UNLINKED_SOP_ID))).rejects.toThrow('NOT_FOUND')
  })

  test('with the switch on the signed-in role sees the sample, labelled as a sample', async () => {
    ;(auth as jest.Mock).mockResolvedValue(session(role))
    render(await Page(params(SOP_ID)))
    expect(screen.getByRole('heading', { level: 1, name: SOP_TITLE })).toBeInTheDocument()
    expect(screen.getByText(BANNER)).toBeVisible()
    expect(screen.getByRole('heading', { level: 2, name: 'Các bước' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Ngoại lệ thường gặp' })).toBeInTheDocument()
    expect(screen.getByText(/Phiên bản 1\.0\.0/)).toBeInTheDocument()
    expect(screen.queryByText(FEEDBACK_PROMPT)).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  test('no session goes to login; farmer and platform admin go to unauthorized', async () => {
    ;(auth as jest.Mock).mockResolvedValue(null)
    await expect(Page(params(SOP_ID))).rejects.toThrow('REDIRECT /login')
    for (const other of ['farmer', 'platform_admin']) {
      ;(auth as jest.Mock).mockResolvedValue(session(other))
      await expect(Page(params(SOP_ID))).rejects.toThrow('REDIRECT /unauthorized')
    }
  })

  test('an unknown sopId is not found', async () => {
    ;(auth as jest.Mock).mockResolvedValue(session(role))
    await expect(Page(params('SOP-DOES-NOT-EXIST'))).rejects.toThrow('NOT_FOUND')
  })
})
