/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { PrismaLotRepository } from '@/infrastructure/db/lot/PrismaLotRepository'
import { ConflictError } from '@/domain/errors'

const calls: string[] = []
let status = 'READY'

jest.mock('@/infrastructure/db/prisma.client', () => {
  const tx = {
    $queryRaw: jest.fn(async (strings: TemplateStringsArray) => {
      const text = strings.join('?')
      calls.push(text.includes('FROM lots') ? 'lock-lot' : 'other-query')
      return text.includes('FROM lots') ? [{ status }] : []
    }),
    lot: {
      findUnique: jest.fn(async () => { calls.push('plain-read'); return { id: 'lot-1', status } }),
      update: jest.fn(async () => { calls.push('update'); return { lot_code: 'LOT-1', qr_image_url: 'u' } }),
    },
    lotCertificate: { createMany: jest.fn(async () => { calls.push('certificates') }) },
  }
  return { prisma: { $transaction: jest.fn(async (run: (t: typeof tx) => unknown) => run(tx)) } }
})

const data = {} as never

describe('PrismaLotRepository.exportQr', () => {
  beforeEach(() => { calls.length = 0; status = 'READY' })

  it('locks the lot row before it reads the status, so two exports of one lot take turns', async () => {
    await new PrismaLotRepository().exportQr('lot-1', data, 'u')
    expect(calls.slice(0, 2)).toEqual(['lock-lot', 'update'])
    expect(calls).not.toContain('plain-read')
  })

  it('answers a conflict (409), not a plain error (500), when the lot was exported already, and writes nothing', async () => {
    status = 'QR_EXPORTED'
    const err = await new PrismaLotRepository().exportQr('lot-1', data, 'u').catch((e) => e)
    expect(err).toBeInstanceOf(ConflictError)
    expect(err).toMatchObject({ code: 'LOT_ALREADY_EXPORTED' })
    expect(calls).toEqual(['lock-lot'])
  })
})
