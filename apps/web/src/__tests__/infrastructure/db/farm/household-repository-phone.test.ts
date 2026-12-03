// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { prisma } from '@/infrastructure/db/prisma.client'
import { PrismaHouseholdRepository } from '@/infrastructure/db/farm/PrismaHouseholdRepository'

jest.mock('@/infrastructure/db/prisma.client', () => ({
  prisma: { household: { findMany: jest.fn(), findUnique: jest.fn() } },
}))

const findMany = prisma.household.findMany as unknown as jest.Mock
const findUnique = prisma.household.findUnique as unknown as jest.Mock

beforeEach(() => jest.clearAllMocks())

describe('PrismaHouseholdRepository.isPhoneTaken: a phone is unique per cooperative', () => {
  const taken = (row: { keycloak_user_id: string | null } | null) => {
    findUnique.mockResolvedValue(row)
    return new PrismaHouseholdRepository().isPhoneTaken('0900000001', 'htx-a')
  }

  test('looks only at this cooperative, by the compound key', async () => {
    await taken(null)
    expect(findUnique).toHaveBeenCalledWith({
      where: { htx_profile_id_phone: { htx_profile_id: 'htx-a', phone: '0900000001' } },
      select: { keycloak_user_id: true },
    })
  })

  test('is free when this cooperative holds no household with it (another cooperative or an unassigned one may)', async () => {
    expect(await taken(null)).toBe(false)
  })

  test('is taken by a linked household of this cooperative', async () => {
    expect(await taken({ keycloak_user_id: 'kc-1' })).toBe(true)
  })

  test('is free for an unlinked household of this cooperative, which the invitation links', async () => {
    expect(await taken({ keycloak_user_id: null })).toBe(false)
  })
})

describe('PrismaHouseholdRepository.isPhoneTakenInAnyHtx: the wide rule of public registration', () => {
  const wide = (rows: Array<{ htx_profile_id: string | null; keycloak_user_id: string | null }>) => {
    findMany.mockResolvedValue(rows)
    return new PrismaHouseholdRepository().isPhoneTakenInAnyHtx('0900000001', 'htx-a')
  }

  test('looks at every cooperative', async () => {
    await wide([])
    expect(findMany).toHaveBeenCalledWith({ where: { phone: '0900000001' }, select: { htx_profile_id: true, keycloak_user_id: true } })
  })

  test('is free when nobody holds it', async () => expect(await wide([])).toBe(false))
  test('is taken by an unlinked household of another cooperative', async () => expect(await wide([{ htx_profile_id: 'htx-b', keycloak_user_id: null }])).toBe(true))
  test('is taken by a linked household of another cooperative', async () => expect(await wide([{ htx_profile_id: 'htx-b', keycloak_user_id: 'kc' }])).toBe(true))
  test('is taken by a household of no cooperative', async () => expect(await wide([{ htx_profile_id: null, keycloak_user_id: null }])).toBe(true))
  test('is taken by a linked household of this cooperative', async () => expect(await wide([{ htx_profile_id: 'htx-a', keycloak_user_id: 'kc' }])).toBe(true))
  test('is free for an unlinked household of this cooperative alone', async () => expect(await wide([{ htx_profile_id: 'htx-a', keycloak_user_id: null }])).toBe(false))
})
