/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with every migration applied, and only when LOT_EXPORT_TEST_DATABASE_URL is set:
//   LOT_EXPORT_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/lot-export-qr-postgres.integration.test.ts
// It never runs in the normal suite, which has no database.

export {} // a module of its own: `url` and `maybe` do not clash with the other suites

const url = process.env.LOT_EXPORT_TEST_DATABASE_URL
const maybe = url ? describe : describe.skip

maybe('two exports of one lot on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let repo: import('@/infrastructure/db/lot/PrismaLotRepository').PrismaLotRepository
  let ConflictError: typeof import('@/domain/errors').ConflictError

  const run = String(Date.now())
  let htxId = ''
  let seq = 0

  beforeAll(async () => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    repo = new (require('@/infrastructure/db/lot/PrismaLotRepository').PrismaLotRepository)()
    ;({ ConflictError } = require('@/domain/errors'))
    htxId = (await prisma.htxProfile.create({ data: { name: 'HTX thử', address: 'x', crop_types: [], htx_code: `X${run.slice(-5)}` } })).id
  })

  afterAll(async () => { await prisma.$disconnect() })

  const readyLot = async () => {
    seq += 1
    return prisma.lot.create({ data: { lot_code: `LX-${run}-${seq}`, commodity: 'Chè', harvest_date: new Date('2026-11-02T00:00:00Z'), status: 'READY', htx_profile_id: htxId } })
  }
  const newCert = async () => {
    seq += 1
    return prisma.htxCertificate.create({
      data: { htx_profile_id: htxId, kind: 'VIETGAP', number: `VG-${seq}-${run}`, issuer: 'Sở NN', issued_on: new Date('2026-01-01T00:00:00Z'), expires_on: new Date(Date.now() + 30 * 86_400_000), file_key: `para/x/Certificates/${seq}.pdf`, file_name: 'c.pdf', file_mime: 'application/pdf', file_size: 10, created_by_id: 'mgr-1' },
    })
  }
  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date())

  it('lets exactly one of two parallel exports win, the other a conflict, and writes one set of certificate rows', async () => {
    const lot = await readyLot()
    const cert = await newCert()
    const attach = { htxProfileId: htxId, ids: [cert.id], today: today() }
    const results = await Promise.allSettled([
      repo.exportQr(lot.id, {} as never, 'u1', undefined, attach),
      repo.exportQr(lot.id, {} as never, 'u2', undefined, attach),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const lost = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected')
    expect(lost).toHaveLength(1)
    expect(lost[0].reason).toBeInstanceOf(ConflictError)
    expect(await prisma.lotCertificate.count({ where: { lot_id: lot.id } })).toBe(1)
    expect((await prisma.lot.findUniqueOrThrow({ where: { id: lot.id } })).status).toBe('QR_EXPORTED')
  })

  it('lets exactly one of two parallel exports of a lot without certificates win', async () => {
    const lot = await readyLot()
    const results = await Promise.allSettled([repo.exportQr(lot.id, {} as never, 'u1'), repo.exportQr(lot.id, {} as never, 'u2')])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const lost = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected')
    expect(lost[0].reason).toBeInstanceOf(ConflictError)
  })

  it('answers a conflict to an export that comes after the first one finished', async () => {
    const lot = await readyLot()
    await repo.exportQr(lot.id, {} as never, 'u1')
    await expect(repo.exportQr(lot.id, {} as never, 'u2')).rejects.toBeInstanceOf(ConflictError)
  })
})
