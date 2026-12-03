// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { prisma } from '@/infrastructure/db/prisma.client'
import { PrismaHouseholdRepository } from '@/infrastructure/db/farm/PrismaHouseholdRepository'

jest.mock('@/infrastructure/db/prisma.client', () => ({
  prisma: { household: { findMany: jest.fn() } },
}))

const findMany = prisma.household.findMany as unknown as jest.Mock
const taken = (rows: Array<{ htx_profile_id: string | null; keycloak_user_id: string | null }>) => {
  findMany.mockResolvedValue(rows)
  return new PrismaHouseholdRepository().isPhoneTaken('0900000001', 'htx-a')
}

beforeEach(() => jest.clearAllMocks())

describe('PrismaHouseholdRepository.isPhoneTaken: a phone is unique per cooperative', () => {
  test('looks only at this cooperative and at households that belong to none', async () => {
    await taken([])
    expect(findMany).toHaveBeenCalledWith({
      where: { phone: '0900000001', OR: [{ htx_profile_id: 'htx-a' }, { htx_profile_id: null }] },
      select: { htx_profile_id: true, keycloak_user_id: true },
    })
  })

  test('is free when no household in this cooperative holds it (another cooperative may)', async () => {
    expect(await taken([])).toBe(false)
  })

  test('is taken by a linked household of this cooperative', async () => {
    expect(await taken([{ htx_profile_id: 'htx-a', keycloak_user_id: 'kc-1' }])).toBe(true)
  })

  test('is free for an unlinked household of this cooperative, which the invitation links', async () => {
    expect(await taken([{ htx_profile_id: 'htx-a', keycloak_user_id: null }])).toBe(false)
  })

  test('is taken by a household that belongs to no cooperative, as before', async () => {
    expect(await taken([{ htx_profile_id: null, keycloak_user_id: null }])).toBe(true)
  })
})
