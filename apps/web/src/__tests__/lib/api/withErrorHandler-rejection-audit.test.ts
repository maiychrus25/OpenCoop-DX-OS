/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { DomainError, ConflictError, UnprocessableError, ValidationError, NotFoundError, ForbiddenError } from '@/domain/errors'
import { logger } from '@/lib/logger'
import { CreateLotUseCase } from '@/application/lot/CreateLotUseCase'

const PARCEL = 'cm0parcel0000000000000001'
const PERIOD = 'cm0period0000000000000001'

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
const post = (body: unknown, type = 'application/json') =>
  new Request('http://localhost/api/leaf-tickets', { method: 'POST', headers: { 'content-type': type }, body: JSON.stringify(body) })

describe('withErrorHandler rejection audit', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockAuth.mockResolvedValue(session)
    mockRecord.mockResolvedValue(undefined)
  })
  afterEach(() => { delete process.env.DXOS_REJECTION_AUDIT })

  it('with the switch off records nothing and reads no session, and the response is as before', async () => {
    const res = await withErrorHandler(async () => { throw refuse('PARCEL_IN_WITHDRAWAL', 'conflict') })(post({ parcel_id: PARCEL }), {}) as any
    expect(res.status).toBe(409)
    expect(res.body.error).toEqual({ code: 'PARCEL_IN_WITHDRAWAL', message: 'Tên Nguyễn Văn A, 900000 đồng', amount: 900000 })
    expect(mockAuth).not.toHaveBeenCalled()
    expect(mockRecord).not.toHaveBeenCalled()
  })

  describe('with the switch on', () => {
    beforeEach(() => { process.env.DXOS_REJECTION_AUDIT = '1' })

    it.each(CODES)('%s is recorded once, with the same response', async (code, kind) => {
      const res = await withErrorHandler(async (req) => { await req.json(); throw refuse(code, kind) })(post({ parcel_id: PARCEL, gross_kg: 40 }), {}) as any
      expect(res.status).toBe(kind === 'conflict' ? 409 : 422)
      expect(res.body.error.code).toBe(code)
      expect(mockRecord).toHaveBeenCalledTimes(1)
      expect(mockRecord).toHaveBeenCalledWith({
        op: 'weighing.rejected', actor: 'user:u-1', htxCode: 'HTX-1',
        details: { code, status: kind === 'conflict' ? 409 : 422, parcel_id: PARCEL, role: 'manager' },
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
      const req = new Request(`http://localhost/api/settlements/${PERIOD}/close`, { method: 'POST' })
      await withErrorHandler(async () => { throw refuse('PERIOD_CHANGED', 'conflict') })(req, { params: Promise.resolve({ id: PERIOD }) })
      expect(mockRecord.mock.calls[0][0]).toMatchObject({ op: 'settlement.rejected', details: { period_id: PERIOD } })
    })


    it('records a DomainError whose message starts with the code, and the answer stays DOMAIN_ERROR', async () => {
      const make = () => new DomainError('WITHDRAWAL_NOT_PASSED: Thửa đất A1 chưa qua thời gian cách ly.')
      const on = await withErrorHandler(async () => { throw make() })(post({}), {}) as any
      expect(mockRecord).toHaveBeenCalledTimes(1)
      expect(mockRecord.mock.calls[0][0]).toMatchObject({ details: { code: 'WITHDRAWAL_NOT_PASSED', status: 422 } })
      delete process.env.DXOS_REJECTION_AUDIT
      const off = await withErrorHandler(async () => { throw make() })(post({}), {}) as any
      expect(on).toEqual(off)
      expect(on.status).toBe(422)
      expect(on.body.error.code).toBe('DOMAIN_ERROR')
    })

    it('does not record a DomainError with other text, or with an unlisted prefix', async () => {
      await withErrorHandler(async () => { throw new DomainError('Nương chưa được duyệt') })(post({}), {})
      await withErrorHandler(async () => { throw new DomainError('SOMETHING_ELSE: x') })(post({}), {})
      expect(mockRecord).not.toHaveBeenCalled()
    })

    it('the real CreateLotUseCase refusal is recorded (a wording change of its code prefix breaks this)', async () => {
      const spray = { status: 'APPROVED', cycle_id: null, entry_date: new Date(Date.now() - 864e5 * 10), activities: [{ safe_harvest_date: new Date(Date.now() + 864e5 * 4) }] }
      const useCase = new CreateLotUseCase(
        { cycleForLine: async () => null, create: async () => ({}) } as never,
        { findById: async () => ({ id: PARCEL, parcel_code: 'A1', status: 'TENDING' }) } as never,
        { findAll: async () => ({ entries: [spray] }) } as never,
      )
      const req = new Request('http://localhost/api/lots', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      const res = await withErrorHandler(async () => { await useCase.execute({ commodity: 'Chè', harvest_date: new Date(Date.now() - 864e5 * 3), parcel_ids: [PARCEL], htx_profile_id: 'h', created_by_id: 'u' } as never); throw new Error('unreachable') })(req, {}) as any
      expect(res.body.error.code).toBe('DOMAIN_ERROR')
      expect(mockRecord).toHaveBeenCalledTimes(1)
      expect(mockRecord.mock.calls[0][0]).toMatchObject({ op: 'lot.rejected', details: { code: 'WITHDRAWAL_NOT_PASSED' } })
    })

    it('still answers 409 when the request URL cannot be parsed', async () => {
      const bad = { url: '::not a url', headers: new Headers() } as unknown as Request
      const res = await withErrorHandler(async () => { throw refuse('TICKET_SETTLED', 'conflict') })(bad, {}) as any
      expect(res.status).toBe(409)
      expect(mockRecord).not.toHaveBeenCalled()
    })

    it('reads body ids only from a JSON body; route ids still count', async () => {
      const upload = post({ parcel_id: PARCEL }, 'multipart/form-data; boundary=x')
      const cloneSpy = jest.spyOn(upload, 'clone')
      await withErrorHandler(async () => { throw refuse('PARCEL_IN_WITHDRAWAL', 'conflict') })(upload, {})
      expect(cloneSpy).not.toHaveBeenCalled()
      expect(mockRecord.mock.calls[0][0].details).toEqual({ code: 'PARCEL_IN_WITHDRAWAL', status: 409, role: 'manager' })
      const json = post({ parcel_id: PARCEL })
      const jsonSpy = jest.spyOn(json, 'clone')
      await withErrorHandler(async () => { throw refuse('PARCEL_IN_WITHDRAWAL', 'conflict') })(json, {})
      expect(jsonSpy).toHaveBeenCalledTimes(1)
      expect(mockRecord.mock.calls[1][0].details.parcel_id).toBe(PARCEL)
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
