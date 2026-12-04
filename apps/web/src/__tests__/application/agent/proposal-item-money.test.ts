/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { proposalItem } from '@/application/agent/proposal-item'
import type { Proposal } from '@/domain/agent/proposal'
import type { Tenant } from '@/lib/api/tenant'

const proposal = { id: 'p1', kind: 'ticket.void', requestedBy: 'req-1', payload: { ticket_id: 't1', reason: 'abc' }, evidence: { rows: [], sha256: '' }, policy: null, status: 'proposed' } as unknown as Proposal
const tenant = (userId: string, role: string) => ({ userId, role, htxCode: 'TC', htxProfileId: 'h' }) as Tenant
const canDecide = (t: Tenant, p: Proposal = proposal) => proposalItem(p, t, new Map()).canDecide

afterEach(() => { delete process.env.DXOS_EMERGENCY_SELF_APPROVAL; delete process.env.DXOS_TWO_PERSON_MONEY; delete process.env.DXOS_DEMO_REALM; delete process.env.DXOS_DEMO_SELF_APPROVAL })

describe('canDecide for a money request', () => {
  it('is false for the requester: the button would only answer SELF_APPROVAL', () => {
    expect(canDecide(tenant('req-1', 'manager'))).toBe(false)
  })

  it('is true for a different manager and false for an accountant (not an approver)', () => {
    expect(canDecide(tenant('mgr-2', 'manager'))).toBe(true)
    expect(canDecide(tenant('acc-1', 'accountant'))).toBe(false)
  })

  it('is true for the requesting manager only while the emergency exception is on', () => {
    process.env.DXOS_EMERGENCY_SELF_APPROVAL = '1'
    expect(canDecide(tenant('req-1', 'manager'))).toBe(false)
    process.env.DXOS_TWO_PERSON_MONEY = '1'
    expect(canDecide(tenant('req-1', 'manager'))).toBe(true)
  })

  it('is true for the requesting manager under the demo exception only with all three switches', () => {
    process.env.DXOS_DEMO_SELF_APPROVAL = '1'
    expect(canDecide(tenant('req-1', 'manager'))).toBe(false)
    process.env.DXOS_DEMO_REALM = '1'
    expect(canDecide(tenant('req-1', 'manager'))).toBe(false)
    process.env.DXOS_TWO_PERSON_MONEY = '1'
    expect(canDecide(tenant('req-1', 'manager'))).toBe(true)
    expect(canDecide(tenant('acc-1', 'accountant'))).toBe(false)
  })

  it('does not change for a request that is not a human money request', () => {
    const other = { ...proposal, kind: 'harvest.approve' } as unknown as Proposal
    expect(canDecide(tenant('req-1', 'manager'), other)).toBe(canDecide(tenant('mgr-2', 'manager'), other))
  })
})
