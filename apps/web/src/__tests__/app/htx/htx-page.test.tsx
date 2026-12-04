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
    expect(findUnique.mock.calls[0][0].select.lots.where).toEqual({ status: 'QR_EXPORTED' })
  })

  it('selects an explicit field list and hands the view nothing else, so a new column cannot reach the browser', async () => {
    const findUnique = prisma.htxProfile.findUnique as jest.Mock
    // A full row as the old `include` returned it; the mock ignores `select`, so the page itself must narrow what it hands over.
    findUnique.mockResolvedValue({
      htx_code: 'TC', name: 'HTX', address: 'a', created_at: new Date(), total_area_ha: 1, contact_phone: null, contact_email: null,
      disease_training_consent_by: 'user-id', _count: { households: 0 },
      lots: [{ id: 'l1', lot_code: 'C-1', commodity: 'Chè', estimated_weight_kg: 5, buyer_name: 'B', destination: 'D', created_by_id: 'u', certificate_keys: ['k'], public_page_data: { parcels: [{ household_name: 'H' }] } }],
    })
    const element = await StorefrontPage({ params: { htx_code: 'TC' } })
    const query = findUnique.mock.calls.at(-1)![0]
    expect(query.include).toBeUndefined()
    expect(query.select.lots.include).toBeUndefined()
    expect(Object.keys(query.select.lots.select).sort()).toEqual(['commodity', 'estimated_weight_kg', 'id', 'lot_code'])
    const htx = element.props.htx
    expect(Object.keys(htx).sort()).toEqual(['_count', 'address', 'contact_email', 'contact_phone', 'created_at', 'lots', 'name', 'total_area_ha'])
    expect(Object.keys(htx.lots[0]).sort()).toEqual(['commodity', 'estimated_weight_kg', 'id', 'lot_code'])
  })
})
