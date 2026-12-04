/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { PrismaClient } from '@prisma/client'
import { PrismaSubjectExportSource } from '@/infrastructure/db/governance/PrismaSubjectExportSource'

const at = new Date('2026-01-01T00:00:00Z')
const rows = (n: number) => Array.from({ length: n }, (_, i) => ({
  id: `r${i}`, ticket_no: 'T', advance_no: 'A', weighed_at: at, advanced_on: at, gross_kg: 1, deduction_pct: 0, net_kg: 1, quantity: 1,
  price_vnd_per_kg: 1, unit_price_vnd: 1, amount_vnd: BigInt(1), status: 'VALID', void_reason: null,
}))

function fake(counts: { tickets: number; advances: number; households?: number }) {
  const household = { findMany: jest.fn().mockResolvedValue(counts.households === 0 ? [] : [{ id: 'hh-1', name: 'N', phone: '0900000001', address: null, bank_bin: null, bank_account: null, bank_account_name: null, created_at: new Date('2026-01-01T00:00:00Z') }]) }
  const freshLeafTicket = { findMany: jest.fn().mockResolvedValue(rows(counts.tickets)) }
  const inputAdvance = { findMany: jest.fn().mockResolvedValue(rows(counts.advances)) }
  return { prisma: { household, freshLeafTicket, inputAdvance } as unknown as PrismaClient, household, freshLeafTicket, inputAdvance }
}

describe('PrismaSubjectExportSource', () => {
  it('binds every query to the cooperative and the subject in the where clause, and reads one row past the cap', async () => {
    const { prisma, household, freshLeafTicket, inputAdvance } = fake({ tickets: 0, advances: 0 })
    await new PrismaSubjectExportSource(prisma).loadHousehold({ htxId: 'htx-a', subjectId: 'hh-1' })
    expect(household.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'hh-1', htx_profile_id: 'htx-a' } }))
    expect(freshLeafTicket.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { htx_profile_id: 'htx-a', household_id: 'hh-1' }, take: 5001 }))
    expect(inputAdvance.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { htx_profile_id: 'htx-a', household_id: 'hh-1' }, take: 5001 }))
  })

  it('never puts the full bank account number into a record', async () => {
    const { prisma, household } = fake({ tickets: 0, advances: 0 })
    household.findMany.mockResolvedValue([{ id: 'hh-1', name: 'N', phone: '0900000001', address: null, bank_bin: '970415', bank_account: '5550001234', bank_account_name: 'N', created_at: new Date('2026-01-01T00:00:00Z') }])
    const out = await new PrismaSubjectExportSource(prisma).loadHousehold({ htxId: 'htx-a', subjectId: 'hh-1' })
    expect(out[0].bankAccount).toBeUndefined()
    expect(JSON.stringify(out)).not.toContain('5550001234')
  })

  it('a subject with no rows gives an empty list, not an error', async () => {
    const { prisma } = fake({ tickets: 0, advances: 0, households: 0 })
    await expect(new PrismaSubjectExportSource(prisma).loadHousehold({ htxId: 'htx-a', subjectId: 'other' })).resolves.toEqual([])
  })

  it('exactly 5000 rows of a dataset is allowed', async () => {
    const { prisma } = fake({ tickets: 5000, advances: 0 })
    const out = await new PrismaSubjectExportSource(prisma).loadHousehold({ htxId: 'htx-a', subjectId: 'hh-1' })
    expect(out.filter((r) => r.dataset === 'leaf_ticket')).toHaveLength(5000)
  })

  it.each([{ tickets: 5001, advances: 0 }, { tickets: 0, advances: 5001 }])('%j is EXPORT_TOO_LARGE, no partial export', async (counts) => {
    const { prisma } = fake(counts)
    await expect(new PrismaSubjectExportSource(prisma).loadHousehold({ htxId: 'htx-a', subjectId: 'hh-1' })).rejects.toMatchObject({ code: 'EXPORT_TOO_LARGE' })
  })
})
