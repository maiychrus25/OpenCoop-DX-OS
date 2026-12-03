/** @jest-environment node */
// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import { LineageRecallUseCase, type LineageReader } from '@/application/lineage/LineageRecallUseCase'
import { verifyEvidenceBundle } from '@/infrastructure/crypto/evidence-bundle-signer'
import type { LotTraceData } from '@/domain/entities/lot-trace-data'

const data = {
  parcels: [{ id: 'p1', code: 'TC-A1' }], tickets: [{ id: 't1', parcel_id: 'p1', batch_id: 'b1', weighed_at: new Date() }],
  batches: [{ id: 'b1', code: 'TC-MS-1' }], lots: [{ id: 'l1', code: 'TC-L1', weight_kg: 10, batch_ids: ['b1'], legacy_parcel_ids: [] }],
  order_lines: [{ id: 'o1', lot_id: 'l1', order_no: 'TC-DH-1', kind: 'RETAIL' as const, recipient: 'Nguyễn Văn A', net_g: 100 }], sprays: [],
}
const reader: LineageReader = {
  load: jest.fn(async () => data),
  loadBackward: jest.fn(async (_h, code) => (code === 'TC-L1'
    ? { lot: { id: 'l1', code: 'TC-L1', batch_ids: [], legacy_links: [{ parcel_id: 'p1', cycle_id: null }] }, batches: [], tickets: [], parcels: [{ id: 'p1', code: 'TC-A1' }], cycles: [], entries: [], proofs: { 'lots:l1': { event_id: '3', hash: 'ab'.repeat(32) } } }
    : null)),
  lotExists: jest.fn(async (_h, code) => code === 'TC-L1'),
  auditChainHead: jest.fn(async () => ({ seq: 7, hash: 'cd'.repeat(32) })),
  publicShowNames: jest.fn(async () => false),
}
const day = new Date('2026-05-01T00:00:00Z')
// Every field that holds a person's name or free text; `activity_detail` and `product_name` are free text that publicView does not touch.
const namedTrace = {
  lot_code: 'TC-L1', total_weight_kg: 10, htx_name: 'HTX TC',
  parcels: [{ parcel_code: 'TC-A1', area_ha: 1, household_name: 'Nguyễn Văn A', crop_type: 'tea', status: 'ACTIVE' }],
  journal_summaries: [{ entry_date: day, activity_type: 'SPRAY', performed_by: 'Trần Thị B', approved_by_id: 'user-1', activity_detail: 'Phun thuốc', product_name: 'Thuốc X', dosage: null, withdrawal_days: 7 }],
  batches: [{ batch_code: 'TC-MS-1', processed_on: '2026-05-02', master_name: 'Lê Văn C', fresh_kg: 50, dry_kg: 10, recovery_ratio: 20, out_of_band: false, grade: 'DINH', kg_in_lot: 10, ticket_count: 1, parcel_codes: ['TC-A1'] }],
} as unknown as LotTraceData
const traces = { getLotByCode: jest.fn(async () => namedTrace), getParcelHarvests: jest.fn() }
const uc = new LineageRecallUseCase(reader, traces)
const caller = (role: string) => ({ htxProfileId: 'h1', htxCode: 'TC', role })

describe('LineageRecallUseCase', () => {
  it('masks retail names for an officer but not for a manager or accountant', async () => {
    const label = async (role: string) => (await uc.drill(caller(role), { kind: 'lot', code: 'TC-L1' })).blast_radius.affected_orders[0].recipient_label
    expect(await label('officer')).toBe('Khách lẻ (tea-shop)')
    expect(await label('manager')).toBe('Nguyễn Văn A')
    expect(await label('accountant')).toBe('Nguyễn Văn A')
  })

  it('answers not found for an unknown root and for a lot of another cooperative', async () => {
    await expect(uc.drill(caller('manager'), { kind: 'lot', code: 'NOPE' })).rejects.toThrow('Không tìm thấy')
    await expect(uc.bundle(caller('manager'), 'OTHER-HTX-LOT')).rejects.toThrow('Không tìm thấy')
    expect(traces.getLotByCode).not.toHaveBeenCalled()
  })

  it('traces a lot backward with the audit count, and answers not found for a lot of another cooperative', async () => {
    const t = await uc.backward(caller('officer'), 'TC-L1')
    expect(t).toMatchObject({ lot_code: 'TC-L1', audit: { with_proof: 1, total: 2 } })
    expect(reader.loadBackward).toHaveBeenCalledWith('h1', 'TC-L1')
    await expect(uc.backward(caller('manager'), 'OTHER')).rejects.toThrow('Không tìm thấy')
  })

  it('signs a bundle with the chain head', async () => {
    const b = await uc.bundle(caller('manager'), 'TC-L1')
    expect(b.audit_chain_head).toEqual({ seq: 7, hash: 'cd'.repeat(32) })
    expect(verifyEvidenceBundle(JSON.parse(JSON.stringify(b)))).toBe(true)
  })

  it('bundle hides person names when the cooperative hides them', async () => {
    ;(reader.publicShowNames as jest.Mock).mockResolvedValueOnce(false)
    const b = await uc.bundle(caller('manager'), 'TC-L1')
    expect(reader.publicShowNames).toHaveBeenCalledWith('h1')
    expect(b.trace.parcels[0].household_name).toBe('')
    expect(b.trace.journal_summaries[0].performed_by).toBe('')
    expect(b.trace.batches![0].master_name).toBeNull()
    const text = JSON.stringify(b)
    for (const name of ['Nguyễn Văn A', 'Trần Thị B', 'Lê Văn C']) expect(text).not.toContain(name)
    // What is not a person stays, so the bundle is still evidence; the redacted bundle still verifies.
    expect(b.trace.parcels[0].parcel_code).toBe('TC-A1')
    expect(b.trace.journal_summaries[0].approved_by_id).toBe('user-1')
    expect(b.trace.htx_name).toBe('HTX TC')
    expect(verifyEvidenceBundle(JSON.parse(JSON.stringify(b)))).toBe(true)
  })

  it('bundle keeps person names when the cooperative shows them', async () => {
    ;(reader.publicShowNames as jest.Mock).mockResolvedValueOnce(true)
    const b = await uc.bundle(caller('officer'), 'TC-L1')
    expect(b.trace.parcels[0].household_name).toBe('Nguyễn Văn A')
    expect(b.trace.journal_summaries[0].performed_by).toBe('Trần Thị B')
    expect(b.trace.batches![0].master_name).toBe('Lê Văn C')
    expect(verifyEvidenceBundle(JSON.parse(JSON.stringify(b)))).toBe(true)
  })
})
