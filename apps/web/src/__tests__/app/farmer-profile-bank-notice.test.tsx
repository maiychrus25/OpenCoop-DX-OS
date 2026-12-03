// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { render, screen, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import FarmerProfilePage from '@/app/farmer/profile/page'

const mockAuth = jest.fn()
const mockHouseholdFindFirst = jest.fn()
const mockHtxFindUnique = jest.fn()
const mockActiveUserLink = jest.fn()

jest.mock('@/auth', () => ({ auth: (...args: unknown[]) => mockAuth(...args) }))
jest.mock('next/navigation', () => ({ redirect: jest.fn() }))
jest.mock('@/infrastructure/db/prisma.client', () => ({
  prisma: {
    household: { findFirst: (a: unknown) => mockHouseholdFindFirst(a) },
    htxProfile: { findUnique: (a: unknown) => mockHtxFindUnique(a) },
  },
}))
jest.mock('@/infrastructure/db/telegram/PrismaTelegramRepository', () => ({
  PrismaTelegramRepository: class {
    activeUserLinkByUser(userId: string) { return mockActiveUserLink(userId) }
  },
}))
jest.mock('@/components/features/telegram/TelegramLinkCard', () => ({ TelegramLinkCard: () => null }))
jest.mock('@/components/features/farmer-web/SignOutButton', () => ({ SignOutButton: () => null }))
jest.mock('@/components/features/zalo/FarmerZaloOptOut', () => ({ FarmerZaloOptOut: () => null }))

const SECTION = 'Cảnh báo đổi tài khoản nhận tiền'

beforeEach(() => {
  jest.clearAllMocks()
  mockAuth.mockResolvedValue({ user: { id: 'u1', name: 'Nguyễn A', htxCode: 'XX' } })
  mockHouseholdFindFirst.mockResolvedValue({ id: 'h1', name: 'Hộ A', phone: '09', parcels: [], htx_profile_id: 'htx-1' })
  mockHtxFindUnique.mockResolvedValue({ id: 'htx-1', name: 'HTX', enabled_packs: [] })
  mockActiveUserLink.mockResolvedValue(null)
})

const section = () => screen.getByRole('region', { name: SECTION })

test('shows the bank change alert section for a farmer with a household, after Bảo mật', async () => {
  render(await FarmerProfilePage())
  const body = section()
  expect(body).toHaveTextContent('Khi HTX đổi ngân hàng hoặc số tài khoản nhận tiền của hộ, anh/chị được báo qua:')
  expect(body).toHaveTextContent('Tin Telegram không chứa tên ngân hàng hay số tài khoản. Nếu không phải anh/chị yêu cầu thay đổi, hãy liên hệ HTX ngay.')
  const order = Array.from(document.querySelectorAll('section[aria-label]')).map(el => el.getAttribute('aria-label'))
  expect(order.indexOf('Bảo mật')).toBeLessThan(order.indexOf(SECTION)!)
})

test('shows the four channels in order with Zalo and mobile app planned', async () => {
  render(await FarmerProfilePage())
  const rows = within(section()).getAllByRole('listitem')
  expect(rows).toHaveLength(4)
  expect(rows[0]).toHaveTextContent('Ứng dụngĐã bật')
  expect(rows[2]).toHaveTextContent('ZaloSắp có')
  expect(rows[3]).toHaveTextContent('App di độngSắp có')
})

test('Telegram shows Đã liên kết when the active user link belongs to this cooperative', async () => {
  mockActiveUserLink.mockResolvedValue({ htxCode: 'XX' })
  render(await FarmerProfilePage())
  expect(within(section()).getAllByRole('listitem')[1]).toHaveTextContent('TelegramĐã liên kết')
  expect(mockActiveUserLink).toHaveBeenCalledWith('u1')
})

test('Telegram shows Chưa liên kết when the household belongs to another cooperative than the session, even with a matching link', async () => {
  mockHouseholdFindFirst.mockResolvedValue({ id: 'h1', name: 'Hộ A', phone: '09', parcels: [], htx_profile_id: 'htx-2' })
  mockActiveUserLink.mockResolvedValue({ htxCode: 'XX' })
  render(await FarmerProfilePage())
  expect(within(section()).getAllByRole('listitem')[1]).toHaveTextContent('TelegramChưa liên kết')
})

test('Telegram shows Chưa liên kết when the active link belongs to another cooperative', async () => {
  mockActiveUserLink.mockResolvedValue({ htxCode: 'YY' })
  render(await FarmerProfilePage())
  expect(within(section()).getAllByRole('listitem')[1]).toHaveTextContent('TelegramChưa liên kết')
})

test('Telegram shows Chưa liên kết when there is no link', async () => {
  render(await FarmerProfilePage())
  expect(within(section()).getAllByRole('listitem')[1]).toHaveTextContent('TelegramChưa liên kết')
})

test('a failed Telegram lookup shows Chưa liên kết and the page still renders', async () => {
  mockActiveUserLink.mockRejectedValue(new Error('db down'))
  render(await FarmerProfilePage())
  expect(within(section()).getAllByRole('listitem')[1]).toHaveTextContent('TelegramChưa liên kết')
  expect(screen.getByRole('heading', { name: 'Tài khoản', level: 1 })).toBeInTheDocument()
})

test('the section is hidden for a farmer without a household', async () => {
  mockHouseholdFindFirst.mockResolvedValue(null)
  render(await FarmerProfilePage())
  expect(screen.queryByRole('region', { name: SECTION })).not.toBeInTheDocument()
})
