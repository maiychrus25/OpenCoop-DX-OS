/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { answerWithMoneyRequest } from '@/lib/api/money-request'

const execute = jest.fn()
const notify = jest.fn()
jest.mock('@/application/agent/CreateMoneyRequestUseCase', () => ({ CreateMoneyRequestUseCase: jest.fn(() => ({ execute })) }))
jest.mock('@/infrastructure/db/agent/PrismaProposalRepository', () => ({ PrismaProposalRepository: jest.fn() }))
jest.mock('@/application/telegram/telegram-services', () => ({ notifyProposalCreated: (...a: unknown[]) => notify(...a) }))

const tenant = { userId: 'acc-1', role: 'accountant', htxCode: 'TC', htxProfileId: 'h', userName: 'K' } as never

beforeEach(() => jest.clearAllMocks())

describe('answerWithMoneyRequest and the approvers', () => {
  it('a new request queues one notification for the approvers and answers 202', async () => {
    execute.mockResolvedValue({ proposalId: 'p1', created: true })
    const res = await answerWithMoneyRequest(tenant, 'ticket.void', { ticket_id: 't1', reason: 'abc' })
    expect(res.status).toBe(202)
    expect(await res.json()).toEqual({ pending: true, proposal_id: 'p1' })
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalledWith('TC', 'p1')
  })

  it('a repeated click returns the open request and queues none', async () => {
    execute.mockResolvedValue({ proposalId: 'p1', created: false })
    const res = await answerWithMoneyRequest(tenant, 'ticket.void', { ticket_id: 't1', reason: 'abc' })
    expect(await res.json()).toEqual({ pending: true, proposal_id: 'p1' })
    expect(notify).not.toHaveBeenCalled()
  })
})
