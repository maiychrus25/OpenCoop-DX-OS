/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { ConflictError, UnprocessableError, ValidationError, NotFoundError, ForbiddenError } from '@/domain/errors'
import { logger } from '@/lib/logger'

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn((body: unknown, init?: ResponseInit) => ({ status: init?.status ?? 200, body })) },
}))
const mockAuth = jest.fn()
jest.mock('@/auth', () => ({ auth: (...a: unknown[]) => mockAuth(...a) }))
const mockRecord = jest.fn()
jest.mock('@/infrastructure/db/audit/PrismaRejectionAuditRepository', () => ({
  PrismaRejectionAuditRepository: jest.fn().mockImplementation(() => ({ record: mockRecord })),
}))

const CODES: Array<[string, 'conflict' | 'unprocessable']> = [
  ['PARCEL_IN_WITHDRAWAL', 'conflict'], ['STOCK_CHANGED', 'conflict'], ['TICKET_SETTLED', 'conflict'],
  ['ALREADY_PAID', 'conflict'], ['LOT_STOCK_SHORT', 'conflict'], ['PERIOD_CHANGED', 'conflict'],
  ['WITHDRAWAL_NOT_PASSED', 'unprocessable'], ['DEVIATION_NOTE_REQUIRED', 'unprocessable'],
]
const refuse = (code: string, kind: string) =>
  kind === 'conflict' ? new ConflictError(code, 'Tên Nguyễn Văn A, 900000 đồng', { amount: 900000 }) : new UnprocessableError(code, 'm', { weight: 5 })

const session = { user: { id: 'u-1', role: 'manager', htxCode: 'HTX-1', name: 'Nguyen Van A' } }
const post = (body: unknown) => new Request('http://localhost/api/leaf-tickets', { method: 'POST', body: JSON.stringify(body) })

describe('withErrorHandler rejection audit', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockAuth.mockResolvedValue(session)
    mockRecord.mockResolvedValue(undefined)
  })
  afterEach(() => { delete process.env.DXOS_REJECTION_AUDIT })

  it('with the switch off records nothing and reads no session, and the response is as before', async () => {
    const res = await withErrorHandler(async () => { throw refuse('PARCEL_IN_WITHDRAWAL', 'conflict') })(post({ parcel_id: 'p1' }), {}) as any
    expect(res.status).toBe(409)
    expect(res.body.error).toEqual({ code: 'PARCEL_IN_WITHDRAWAL', message: 'Tên Nguyễn Văn A, 900000 đồng', amount: 900000 })
    expect(mockAuth).not.toHaveBeenCalled()
    expect(mockRecord).not.toHaveBeenCalled()
  })

  describe('with the switch on', () => {
    beforeEach(() => { process.env.DXOS_REJECTION_AUDIT = '1' })

    it.each(CODES)('%s is recorded once, with the same response', async (code, kind) => {
      const res = await withErrorHandler(async (req) => { await req.json(); throw refuse(code, kind) })(post({ parcel_id: 'p1', gross_kg: 40 }), {}) as any
      expect(res.status).toBe(kind === 'conflict' ? 409 : 422)
      expect(res.body.error.code).toBe(code)
      expect(mockRecord).toHaveBeenCalledTimes(1)
      expect(mockRecord).toHaveBeenCalledWith({
        op: 'weighing.rejected', actor: 'user:u-1', htxCode: 'HTX-1',
        details: { code, status: kind === 'conflict' ? 409 : 422, parcel_id: 'p1', role: 'manager', htx_code: 'HTX-1' },
      })
    })

    it.each([
      ['validation', () => new ValidationError('x')],
      ['not found', () => new NotFoundError('x')],
      ['forbidden', () => new ForbiddenError('x')],
      ['another conflict code', () => new ConflictError('NO_PRICE_TODAY', 'x')],
    ])('does not record a %s', async (_n, make) => {
      await withErrorHandler(async () => { throw make() })(post({}), {})
      expect(mockRecord).not.toHaveBeenCalled()
    })

    it('records nothing when there is no session', async () => {
      mockAuth.mockResolvedValue(null)
      const res = await withErrorHandler(async () => { throw refuse('TICKET_SETTLED', 'conflict') })(post({}), {}) as any
      expect(res.status).toBe(409)
      expect(mockRecord).not.toHaveBeenCalled()
    })

    it('names the route segment id', async () => {
      const req = new Request('http://localhost/api/settlements/per-1/close', { method: 'POST' })
      await withErrorHandler(async () => { throw refuse('PERIOD_CHANGED', 'conflict') })(req, { params: Promise.resolve({ id: 'per-1' }) })
      expect(mockRecord.mock.calls[0][0]).toMatchObject({ op: 'settlement.rejected', details: { period_id: 'per-1' } })
    })

    it('keeps the response and logs one line when the audit write throws', async () => {
      mockRecord.mockRejectedValue(new Error('db down: secret detail'))
      const warn = jest.spyOn(logger, 'warn').mockImplementation(() => {})
      const res = await withErrorHandler(async () => { throw refuse('ALREADY_PAID', 'conflict') })(post({}), {}) as any
      expect(res.status).toBe(409)
      expect(res.body.error.code).toBe('ALREADY_PAID')
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn).toHaveBeenCalledWith('Rejection audit write failed', { op: 'weighing.rejected', code: 'ALREADY_PAID' })
      warn.mockRestore()
    })
  })
})
