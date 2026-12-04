/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { GET as detail } from '@/app/api/agent/conversations/[id]/route'
import { POST as close } from '@/app/api/agent/conversations/[id]/close/route'
import { ConversationService } from '@/application/care/ConversationService'
import { requireTenant } from '@/lib/api/tenant'

const actions = { takeOver: jest.fn(), release: jest.fn(), close: jest.fn() }
const tickets = { forSession: jest.fn() }
const sessions = { listCare: jest.fn(), getCare: jest.fn() }
const staffReplies = { sendStaff: jest.fn() }

jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/application/care/care-services', () => ({ conversationService: () => new ConversationService({ sessions, staffReplies, actions, tickets } as never) }))

const ID = '3f2b1c2e-8a5d-4c1b-9d57-0c8e8b0a1f11'
const ctx = { params: Promise.resolve({ id: ID }) }
const session = { id: ID, channel: 'telegram', workflowKind: 'sales', status: 'closed', assignedTo: 'u1', handedOffAt: null, lastMessageAt: new Date(), createdAt: new Date(), externalUserId: '555', summaryParts: null }
const post = (body?: unknown) => new Request('http://web/x', { method: 'POST', ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }) })
const as = (role: string) => (requireTenant as jest.Mock).mockResolvedValue({ userId: 'u1', role, htxCode: 'TC', htxProfileId: 'p1' })
const PROOF = 'Đã gọi lại khách và xử lý xong'

beforeEach(() => {
  jest.clearAllMocks()
  delete process.env.DXOS_CARE_TICKETS
  as('manager')
  sessions.getCare.mockResolvedValue({ session, messages: [] })
})
afterAll(() => {
  delete process.env.DXOS_CARE_TICKETS
})

describe('close with the switch off', () => {
  it('calls the action with the three arguments it always had and does not read the body', async () => {
    actions.close.mockResolvedValue('ok')
    const res = await close(post('{not json'), ctx)
    expect(res.status).toBe(200)
    expect(actions.close).toHaveBeenCalledWith('TC', ID, { id: 'u1', role: 'manager' })
    expect(actions.close.mock.calls[0]).toHaveLength(3)
  })

  it('the detail says ticket: null and never asks for a ticket', async () => {
    const body = await (await detail(new Request('http://web/x'), ctx)).json()
    expect(body.data.ticket).toBeNull()
    expect(tickets.forSession).not.toHaveBeenCalled()
  })
})

describe('close with the switch on', () => {
  beforeEach(() => {
    process.env.DXOS_CARE_TICKETS = '1'
  })

  it('passes the proof to the action', async () => {
    actions.close.mockResolvedValue('ok')
    expect((await close(post({ resolution_proof_vi: PROOF }), ctx)).status).toBe(200)
    expect(actions.close).toHaveBeenCalledWith('TC', ID, { id: 'u1', role: 'manager' }, { resolutionProofVi: PROOF })
  })

  it('an empty body reaches the action without proof (the action decides)', async () => {
    actions.close.mockResolvedValue('ok')
    expect((await close(post(), ctx)).status).toBe(200)
    expect(actions.close).toHaveBeenCalledWith('TC', ID, { id: 'u1', role: 'manager' }, { resolutionProofVi: undefined })
  })

  it('close route maps EVIDENCE_REQUIRED, TICKET_NO_OWNER, OPEN_ACCEPTANCE_TASK', async () => {
    const cases: [string, number, string][] = [
      ['evidence_required', 422, 'EVIDENCE_REQUIRED'],
      ['ticket_no_owner', 409, 'TICKET_NO_OWNER'],
      ['open_acceptance_task', 409, 'OPEN_ACCEPTANCE_TASK'],
    ]
    for (const [outcome, status, code] of cases) {
      actions.close.mockResolvedValueOnce(outcome)
      const res = await close(post({ resolution_proof_vi: PROOF }), ctx)
      expect(res.status).toBe(status)
      expect((await res.json()).error.code).toBe(code)
    }
  })

  it('an unknown field or a non-string proof is 400 and the action is not called', async () => {
    expect((await close(post({ resolution_proof_vi: PROOF, extra: 1 }), ctx)).status).toBe(400)
    expect((await close(post({ resolution_proof_vi: 5 }), ctx)).status).toBe(400)
    expect(actions.close).not.toHaveBeenCalled()
  })

  it('the proof text is never in an error answer', async () => {
    actions.close.mockResolvedValueOnce('evidence_required')
    const res = await close(post({ resolution_proof_vi: PROOF }), ctx)
    expect(JSON.stringify(await res.json())).not.toContain('xử lý xong')
  })

  it.each(['farmer', 'accountant'])('farmer and accountant get 403 on close (%s)', async (role) => {
    as(role)
    expect((await close(post({ resolution_proof_vi: PROOF }), ctx)).status).toBe(403)
    expect(actions.close).not.toHaveBeenCalled()
  })

  it('the detail carries the ticket of the caller cooperative', async () => {
    const view = { id: 't-1', status: 'open', ownerUserId: 'u1', openedAt: '2026-12-04T01:00:00.000Z', firstResponseAt: null, closeKind: null, closedAt: null, resolutionProofVi: null, reopenCount: 0, previousTicketId: null, pausedAt: null }
    tickets.forSession.mockResolvedValue(view)
    const body = await (await detail(new Request('http://web/x'), ctx)).json()
    expect(body.data.ticket).toEqual(view)
    expect(tickets.forSession).toHaveBeenCalledWith('TC', ID)
  })

  it('a session that never had a ticket says null', async () => {
    tickets.forSession.mockResolvedValue(null)
    expect((await (await detail(new Request('http://web/x'), ctx)).json()).data.ticket).toBeNull()
  })
})
