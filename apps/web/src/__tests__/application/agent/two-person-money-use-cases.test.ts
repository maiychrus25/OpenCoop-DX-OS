/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { CreateLedgerAdjustmentUseCase, RecordPayoutUseCase } from '@/application/ledger/SettlementUseCases'
import { VoidFreshLeafTicketUseCase } from '@/application/weighing/VoidFreshLeafTicketUseCase'
import { ForbiddenError } from '@/domain/errors'
import {
  emergencySelfApprovalMaxVnd,
  isEmergencySelfApprovalEnabled,
  isTwoPersonMoneyEnabled,
  requireSecondPerson,
} from '@/lib/flags/two-person-money'
import { secondPersonGrant } from '@/application/agent/actions/money-grant'
import { FakeSettlementPort } from '../../../../__tests__/__mocks__/settlement-fakes'
import { FakeTicketPort, NOW, actor } from '../../../../__tests__/__mocks__/weighing-fakes'

const grant = secondPersonGrant({ requestedBy: { sub: 'requester-1', name: 'A', role: 'accountant', at: '' }, proposalId: 'p-1' })!
const manager = { userId: 'mgr-2', role: 'manager', htxProfileId: 'htx-tc', htxCode: 'TC' }
const accountant = { ...manager, userId: 'acc-1', role: 'accountant' }

const KEYS = ['DXOS_TWO_PERSON_MONEY', 'DXOS_EMERGENCY_SELF_APPROVAL', 'DXOS_EMERGENCY_SELF_APPROVAL_MAX_VND'] as const
const saved: Record<string, string | undefined> = {}
beforeEach(() => { for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k] } })
afterEach(() => { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] } })

describe('the switches', () => {
  it('are off by default and read at call time', () => {
    expect(isTwoPersonMoneyEnabled()).toBe(false)
    process.env.DXOS_TWO_PERSON_MONEY = 'true'
    expect(isTwoPersonMoneyEnabled()).toBe(true)
    process.env.DXOS_TWO_PERSON_MONEY = '0'
    expect(isTwoPersonMoneyEnabled()).toBe(false)
  })

  it('the emergency switch needs the two-person switch too', () => {
    process.env.DXOS_EMERGENCY_SELF_APPROVAL = '1'
    expect(isEmergencySelfApprovalEnabled()).toBe(false)
    process.env.DXOS_TWO_PERSON_MONEY = '1'
    expect(isEmergencySelfApprovalEnabled()).toBe(true)
  })

  it.each([['', null], ['0', null], ['-5', null], ['abc', null], ['1.5', null], ['1e6', null], ['500000', BigInt(500000)]])('limit %p reads as %p', (raw, expected) => {
    process.env.DXOS_EMERGENCY_SELF_APPROVAL_MAX_VND = raw
    expect(emergencySelfApprovalMaxVnd()).toBe(expected)
  })

  it('requireSecondPerson: no-op when off; with it on only a grant passes', () => {
    expect(() => requireSecondPerson(undefined)).not.toThrow()
    process.env.DXOS_TWO_PERSON_MONEY = '1'
    expect(() => requireSecondPerson(grant)).not.toThrow()
    for (const bad of [undefined, { recordedBy: '', proposalId: 'p' }, { recordedBy: 'u', proposalId: '' }]) { // built by hand on purpose: the refusal must not trust the shape
      const err = (() => { try { requireSecondPerson(bad as never) } catch (e) { return e as ForbiddenError } })()
      expect(err).toBeInstanceOf(ForbiddenError)
      expect(err!.code).toBe('SECOND_PERSON_REQUIRED')
    }
  })
})

describe('VoidFreshLeafTicketUseCase with the two-person rule', () => {
  const make = () => {
    const port = new FakeTicketPort()
    port.voidOutcome = { kind: 'voided', ticket: { id: 't1' } as never }
    return { port, spy: jest.spyOn(port, 'voidTicket') }
  }

  it('off: a direct call writes as before, with the caller as the recorded person', async () => {
    const { port, spy } = make()
    await new VoidFreshLeafTicketUseCase(port, () => NOW).execute(actor, 't1', 'Cân nhầm')
    expect(spy).toHaveBeenCalledWith({ htxProfileId: 'htx-tc', id: 't1', reason: 'Cân nhầm', userId: 'acc-1', at: NOW })
  })

  it('on: a direct call is refused with SECOND_PERSON_REQUIRED and nothing is written', async () => {
    process.env.DXOS_TWO_PERSON_MONEY = '1'
    const { port, spy } = make()
    const err = await new VoidFreshLeafTicketUseCase(port).execute({ ...actor, role: 'manager' }, 't1', 'Cân nhầm').catch((e) => e)
    expect(err).toBeInstanceOf(ForbiddenError)
    expect(err.code).toBe('SECOND_PERSON_REQUIRED')
    expect(spy).not.toHaveBeenCalled()
  })

  it('on: the executor grant records the requester, not the approver', async () => {
    process.env.DXOS_TWO_PERSON_MONEY = '1'
    const { port, spy } = make()
    await new VoidFreshLeafTicketUseCase(port, () => NOW).execute({ ...actor, userId: 'mgr-2', role: 'manager' }, 't1', 'Cân nhầm', grant)
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ userId: 'requester-1' }))
  })
})

describe('RecordPayoutUseCase with the two-person rule', () => {
  const setup = () => {
    const port = new FakeSettlementPort()
    const spy = jest.spyOn(port, 'payLine').mockResolvedValue({ kind: 'paid', line: {} as never })
    return { port, spy }
  }
  const input = { method: 'CASH' as const, ref: 'TM-1' }

  it('off: a direct call reaches the port as before', async () => {
    const { port, spy } = setup()
    await new RecordPayoutUseCase(port).execute(accountant, 'p-1', 'l-1', input)
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ userId: 'acc-1', lineId: 'l-1' }))
  })

  it('on: a direct call (manager or accountant) is refused before the port', async () => {
    process.env.DXOS_TWO_PERSON_MONEY = '1'
    const { port, spy } = setup()
    for (const actorOf of [manager, accountant]) {
      const err = await new RecordPayoutUseCase(port).execute(actorOf, 'p-1', 'l-1', input).catch((e) => e)
      expect(err.code).toBe('SECOND_PERSON_REQUIRED')
    }
    expect(spy).not.toHaveBeenCalled()
  })

  it('on: the executor grant records the requester', async () => {
    process.env.DXOS_TWO_PERSON_MONEY = '1'
    const { port, spy } = setup()
    await new RecordPayoutUseCase(port).execute(manager, 'p-1', 'l-1', input, grant)
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ userId: 'requester-1' }))
  })
})

describe('CreateLedgerAdjustmentUseCase with the two-person rule', () => {
  const input = { household_id: 'hh-1', amount_vnd: '-50000', reason: 'Sửa số dư sai' }
  const setup = () => {
    const port = new FakeSettlementPort()
    return { port, spy: jest.spyOn(port, 'addAdjustment') }
  }

  it('off: unchanged; an accountant is still refused by the role check', async () => {
    const { port, spy } = setup()
    await new CreateLedgerAdjustmentUseCase(port).execute(manager, input)
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ userId: 'mgr-2' }))
    await expect(new CreateLedgerAdjustmentUseCase(port).execute(accountant, input)).rejects.toBeInstanceOf(ForbiddenError)
  })

  it('on: a direct manager call is refused and nothing is written', async () => {
    process.env.DXOS_TWO_PERSON_MONEY = '1'
    const { port, spy } = setup()
    const err = await new CreateLedgerAdjustmentUseCase(port).execute(manager, input).catch((e) => e)
    expect(err.code).toBe('SECOND_PERSON_REQUIRED')
    expect(spy).not.toHaveBeenCalled()
  })

  it('on: the executor grant records the requester', async () => {
    process.env.DXOS_TWO_PERSON_MONEY = '1'
    const { port, spy } = setup()
    await new CreateLedgerAdjustmentUseCase(port).execute(manager, input, grant)
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ userId: 'requester-1', amountVnd: BigInt(-50000) }))
  })
})
