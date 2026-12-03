// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { prisma } from '@/infrastructure/db/prisma.client'
import StorefrontPage from '@/app/htx/[htx_code]/page'

jest.mock('@/infrastructure/db/prisma.client', () => ({ prisma: { htxProfile: { findUnique: jest.fn() } } }))
jest.mock('@/application/care/entry-link', () => ({ careEntryLink: jest.fn(async () => null) }))
jest.mock('@/app/htx/[htx_code]/_components/StorefrontView', () => ({ StorefrontView: () => null }))

describe('public cooperative page /htx/<code>', () => {
  it('htx page lists only exported lots', async () => {
    const findUnique = prisma.htxProfile.findUnique as jest.Mock
    findUnique.mockResolvedValue({ htx_code: 'TC', name: 'HTX', lots: [], _count: { households: 0 } })
    await StorefrontPage({ params: { htx_code: 'TC' } })
    expect(findUnique.mock.calls[0][0].include.lots.where).toEqual({ status: 'QR_EXPORTED' })
  })
})
