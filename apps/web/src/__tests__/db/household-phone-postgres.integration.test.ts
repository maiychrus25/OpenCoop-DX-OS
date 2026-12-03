/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with every migration applied, and only when HOUSEHOLD_PHONE_TEST_DATABASE_URL is set
// (scripts/db-integration.sh sets it):
//   HOUSEHOLD_PHONE_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/household-phone-postgres.integration.test.ts
// It never runs in the normal suite, which has no database. Phones carry a per-run suffix so other suites' rows do not matter.

import { readFileSync } from 'fs'
import { join } from 'path'

export {}

const url = process.env.HOUSEHOLD_PHONE_TEST_DATABASE_URL
const maybe = url ? describe : describe.skip

const MIGRATION = readFileSync(
  join(__dirname, '..', '..', '..', 'prisma', 'migrations', '20261204062000_household_phone_per_htx_unique', 'migration.sql'),
  'utf8',
)
// The migration's statements, and the rollback statements its trailing comment block holds.
const forward = MIGRATION.split('\n').filter((line) => !line.startsWith('--')).join('\n').split(';').map((s) => s.trim()).filter(Boolean)
const rollback = MIGRATION.split('\n').filter((line) => /^-- (DROP|CREATE) /.test(line)).map((line) => line.slice(3).replace(/;$/, ''))

class Undo extends Error {}

maybe('household phone per cooperative on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  const run = String(Date.now()).slice(-7)
  const phone = (n: number) => `09${run}${n}`
  const created: string[] = []
  let htxA = ''
  let htxB = ''

  const make = async (data: { name: string; phone: string; htx_profile_id: string | null }) => {
    const h = await prisma.household.create({ data })
    created.push(h.id)
    return h
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    const coop = (tag: string) => prisma.htxProfile.create({ data: { name: `HTX ${tag}`, address: 'x', crop_types: [], htx_code: `${tag}${run}` } })
    htxA = (await coop('PA')).id
    htxB = (await coop('PB')).id
  })

  afterAll(async () => {
    await prisma.household.deleteMany({ where: { id: { in: created } } })
    await prisma.htxProfile.deleteMany({ where: { id: { in: [htxA, htxB] } } })
    await prisma.$disconnect()
  })

  it('has the three statements and the three rollback statements this suite replays', () => {
    expect(forward).toHaveLength(3)
    expect(rollback).toHaveLength(3)
  })

  it('keeps old data unchanged: rolling back to the global rule and migrating again changes no row (the transaction is undone)', async () => {
    await make({ name: 'Old 1', phone: phone(1), htx_profile_id: htxA })
    await make({ name: 'Old 2', phone: phone(2), htx_profile_id: htxB })
    await make({ name: 'Old 3', phone: phone(3), htx_profile_id: null })
    await make({ name: 'Old 4', phone: phone(4), htx_profile_id: null })
    const snapshot = () => prisma.household.findMany({ where: { id: { in: created } }, orderBy: { id: 'asc' }, select: { id: true, name: true, phone: true, htx_profile_id: true } })
    const before = await snapshot()
    expect(before).toHaveLength(4)

    await expect(
      prisma.$transaction(async (tx) => {
        for (const statement of rollback) await tx.$executeRawUnsafe(statement)
        // Back on the global rule: the same phone in another cooperative is refused.
        await tx.$executeRawUnsafe('SAVEPOINT global_rule')
        await expect(tx.household.create({ data: { name: 'Dup', phone: phone(1), htx_profile_id: htxB } })).rejects.toMatchObject({ code: 'P2002' })
        await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT global_rule')
        for (const statement of forward) await tx.$executeRawUnsafe(statement)
        expect(await tx.household.findMany({ where: { id: { in: created } }, orderBy: { id: 'asc' }, select: { id: true, name: true, phone: true, htx_profile_id: true } })).toEqual(before)
        throw new Undo()
      }),
    ).rejects.toBeInstanceOf(Undo)

    expect(await snapshot()).toEqual(before)
  })

  it('accepts the same phone in two cooperatives', async () => {
    const a = await make({ name: 'Same A', phone: phone(5), htx_profile_id: htxA })
    const b = await make({ name: 'Same B', phone: phone(5), htx_profile_id: htxB })
    expect(a.phone).toBe(b.phone)
    expect(a.id).not.toBe(b.id)
  })

  it('refuses the same phone twice in one cooperative', async () => {
    await make({ name: 'Once', phone: phone(6), htx_profile_id: htxA })
    await expect(prisma.household.create({ data: { name: 'Twice', phone: phone(6), htx_profile_id: htxA } })).rejects.toMatchObject({ code: 'P2002' })
  })

  it('refuses the same phone twice among households that belong to no cooperative (partial index)', async () => {
    await make({ name: 'Free 1', phone: phone(7), htx_profile_id: null })
    await expect(prisma.household.create({ data: { name: 'Free 2', phone: phone(7), htx_profile_id: null } })).rejects.toMatchObject({ code: 'P2002' })
  })

  it('lets a phone of an unassigned household also exist inside a cooperative', async () => {
    await make({ name: 'Free 3', phone: phone(8), htx_profile_id: null })
    await expect(make({ name: 'Member 3', phone: phone(8), htx_profile_id: htxA })).resolves.toBeDefined()
  })

  it('finds a household by the compound key', async () => {
    const found = await prisma.household.findUnique({ where: { htx_profile_id_phone: { htx_profile_id: htxB, phone: phone(5) } } })
    expect(found?.name).toBe('Same B')
  })
})
