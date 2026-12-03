// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import { prisma } from '@/infrastructure/db/prisma.client'
import { logger } from '@/lib/logger'
import StorefrontPage from '../page'

const mockList = jest.fn()
jest.mock('@/application/care/entry-link', () => ({ careEntryLink: jest.fn().mockResolvedValue(null) }))

jest.mock('@/infrastructure/db/repositories/prisma-installed-app-repository', () => ({
  PrismaInstalledAppRepository: jest.fn(() => ({ list: mockList })),
}))
jest.mock('@/infrastructure/db/prisma.client', () => ({
  prisma: { htxProfile: { findUnique: jest.fn() }, lot: { findMany: jest.fn() } },
}))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }))

const readyLot = { lot_code: 'TC-READY', commodity: 'Chè xanh', estimated_weight_kg: 9 }
const publishedLot = { lot_code: 'TC QR', commodity: 'Trà sao', estimated_weight_kg: null }
const htx = {
  id: 'profile-tc', htx_code: 'TC', name: 'HTX Tân Cương', address: 'Thái Nguyên',
  contact_phone: '02081234567', contact_email: 'htx@example.org', created_at: new Date('2021-06-09'),
  total_area_ha: 8, _count: { households: 4 }, lots: [readyLot],
}
const app = (id: string, publicPrefixes = ['/public/']) => ({ id, publicPrefixes })
const page = () => StorefrontPage({ params: { htx_code: 'TC' } })

beforeEach(() => {
  jest.clearAllMocks()
  ;(prisma.htxProfile.findUnique as jest.Mock).mockResolvedValue(htx)
  ;(prisma.lot.findMany as jest.Mock).mockResolvedValue([publishedLot])
  mockList.mockResolvedValue([])
})

test('only lists trace links for exported lots owned by the profile and preserves its public contact links', async () => {
  render(await page())
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('HTX Tân Cương')
  expect(screen.getByText('Số lượng ước tính 9 kg')).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Xem truy xuất lô TC-READY' })).not.toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Xem truy xuất lô TC QR' })).toHaveAttribute('href', '/q/TC%20QR')
  expect(screen.getAllByRole('link', { name: /Liên hệ/ }).every(link => link.getAttribute('href') === '#contact')).toBe(true)
  expect(screen.getByRole('link', { name: '02081234567' })).toHaveAttribute('href', 'tel:02081234567')
  expect(screen.getByRole('link', { name: 'htx@example.org' })).toHaveAttribute('href', 'mailto:htx@example.org')
  const publicFields = { lot_code: true, commodity: true, estimated_weight_kg: true }
  expect(prisma.lot.findMany).toHaveBeenCalledWith({
    where: { htx_profile_id: htx.id, status: 'QR_EXPORTED' },
    orderBy: { created_at: 'desc' }, take: 20, select: publicFields,
  })
  expect(prisma.htxProfile.findUnique).toHaveBeenCalledWith({
    where: { htx_code: 'TC' },
    select: {
      id: true, htx_code: true, name: true, address: true, contact_phone: true, contact_email: true,
      total_area_ha: true, created_at: true, _count: { select: { households: true } },
      lots: { where: { status: 'READY' }, orderBy: { created_at: 'desc' }, take: 20, select: publicFields },
    },
  })
})

test('links to the installed public shop and tour with the profile tenant code', async () => {
  mockList.mockResolvedValue([app('tea-shop'), app('tea-tour')])
  render(await page())
  expect(mockList).toHaveBeenCalledWith('TC')
  expect(screen.getByRole('link', { name: 'Gian hàng' })).toHaveAttribute('href', '/apps/tea-shop/public/TC')
  expect(screen.getByRole('link', { name: 'Đặt tour' })).toHaveAttribute('href', '/apps/tea-tour/public/TC')
})

test('omits unavailable apps and routes that the manifest does not expose publicly', async () => {
  mockList.mockResolvedValue([app('tea-tour', []), app('farm-supply')])
  render(await page())
  expect(screen.queryByRole('link', { name: 'Gian hàng' })).not.toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Đặt tour' })).not.toBeInTheDocument()
})

test('the profile remains available when mini-app availability cannot be read', async () => {
  mockList.mockRejectedValue(new Error('unavailable'))
  ;(prisma.htxProfile.findUnique as jest.Mock).mockResolvedValue({ ...htx, lots: [], contact_phone: null, contact_email: null })
  ;(prisma.lot.findMany as jest.Mock).mockResolvedValue([])
  render(await page())
  expect(screen.getByText(/chưa có lô hàng nào/)).toBeInTheDocument()
  expect(screen.getByText(/chưa công bố mã QR/)).toBeInTheDocument()
  expect(screen.getByText(/chưa cập nhật thông tin liên hệ/)).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Gian hàng' })).not.toBeInTheDocument()
  expect(logger.error).toHaveBeenCalledWith('Public storefront mini-app lookup failed', { htx_code: 'TC', cause: expect.any(Error) })
})
