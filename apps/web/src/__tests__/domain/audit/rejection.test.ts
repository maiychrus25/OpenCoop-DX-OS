// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { AUDITED_REFUSAL_CODES, buildRejectionDetails, rejectionOpOf } from '@/domain/audit/rejection'

describe('rejection audit rules', () => {
  it('audits exactly the eight refusal codes', () => {
    expect(Array.from(AUDITED_REFUSAL_CODES).sort()).toEqual([
      'ALREADY_PAID', 'DEVIATION_NOTE_REQUIRED', 'LOT_STOCK_SHORT', 'PARCEL_IN_WITHDRAWAL',
      'PERIOD_CHANGED', 'STOCK_CHANGED', 'TICKET_SETTLED', 'WITHDRAWAL_NOT_PASSED',
    ])
  })

  it.each([
    ['/api/leaf-tickets', 'weighing.rejected'],
    ['/api/leaf-tickets/t1/void', 'weighing.rejected'],
    ['/api/parcels/p1/approve-harvest', 'harvest.rejected'],
    ['/api/processing-batches/b1/finish', 'batch.rejected'],
    ['/api/lots/from-batches', 'lot.rejected'],
    ['/api/settlements/s1/close', 'settlement.rejected'],
    ['/api/sales/orders', 'sales.rejected'],
    ['/api/agent/proposals/x/decision', 'business.rejected'],
  ])('names %s as %s', (path, op) => {
    expect(rejectionOpOf(path)).toBe(op)
  })

  it('keeps only the code, the status and plain ids', () => {
    const body = { parcel_id: 'cm0parcel0000000000000001', household_id: 'hh-1', gross_kg: 12.5, amount_vnd: 900000, note: 'Nguyen Van A 0900000000' }
    const details = buildRejectionDetails('/api/leaf-tickets', 'PARCEL_IN_WITHDRAWAL', 409, {}, body)
    expect(details).toEqual({ code: 'PARCEL_IN_WITHDRAWAL', status: 409, parcel_id: 'cm0parcel0000000000000001' })
  })

  it('takes ids from route segments and never copies anything an error object might carry', () => {
    const details = buildRejectionDetails('/api/settlements/per-9/lines/l1/payout', 'ALREADY_PAID', 409, { id: 'cm0period0000000000000009', lineId: 'cm0line00000000000000001', name: 'Tran B', amount: 5 }, null)
    expect(details).toEqual({ code: 'ALREADY_PAID', status: 409, period_id: 'cm0period0000000000000009' })
  })

  it('drops an id that is not a plain id, such as free text', () => {
    expect(buildRejectionDetails('/api/lots', 'STOCK_CHANGED', 409, {}, { lot_id: 'a b, Nguyen' })).toEqual({ code: 'STOCK_CHANGED', status: 409 })
  })

  it.each(['0900123456', 'Nguyen', '123456789012345678901234567890', 'cm0parcel0000000000000001x', 'CM0PARCEL0000000000000001'])('drops %s under an id key', (value) => {
    expect(buildRejectionDetails('/api/leaf-tickets', 'PARCEL_IN_WITHDRAWAL', 409, {}, { parcel_id: value })).toEqual({ code: 'PARCEL_IN_WITHDRAWAL', status: 409 })
    expect(buildRejectionDetails('/api/lots/x', 'STOCK_CHANGED', 409, { id: value }, null)).toEqual({ code: 'STOCK_CHANGED', status: 409 })
  })
})
