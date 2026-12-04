/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { DeleteJournalEntryUseCase } from '@/application/journal/DeleteJournalEntryUseCase'
import { DeleteParcelUseCase } from '@/application/farm/DeleteParcelUseCase'
import { PolicyCheckUnavailableError } from '@/domain/errors'
import { LegalHoldActiveError } from '@/domain/governance/legal-hold'

const journalPort = {
  findById: jest.fn(),
  delete: jest.fn(),
}
const parcelPort = {
  findById: jest.fn(),
  countActiveLotLinks: jest.fn(),
  delete: jest.fn(),
}
const isHeld = jest.fn()
const hold = { port: { isHeld }, htxId: 'p-1' }

beforeEach(() => {
  jest.resetAllMocks()
  journalPort.findById.mockResolvedValue({ id: 'e1', household_id: 'hh-1', status: 'DRAFT' })
  journalPort.delete.mockResolvedValue(undefined)
  parcelPort.findById.mockResolvedValue({ id: 'pc1', household_id: 'hh-1' })
  parcelPort.countActiveLotLinks.mockResolvedValue(0)
  parcelPort.delete.mockResolvedValue(undefined)
})

const journal = (h?: typeof hold) => new DeleteJournalEntryUseCase(journalPort as never, h).execute('e1', 'FARMER', 'hh-1')
const parcel = (h?: typeof hold) => new DeleteParcelUseCase(parcelPort as never, h).execute('pc1')

describe.each([
  ['journal entry', journal, journalPort.delete],
  ['parcel', parcel, parcelPort.delete],
])('delete of a %s', (_name, run, del) => {
  it('switch off (no hold given): deletes and consults nothing', async () => {
    await run(undefined)
    expect(del).toHaveBeenCalledTimes(1)
    expect(isHeld).not.toHaveBeenCalled()
  })

  it('switch on, no hold: deletes, after asking the household scope of the cooperative', async () => {
    isHeld.mockResolvedValue(false)
    await run(hold)
    expect(isHeld).toHaveBeenCalledWith({ htxId: 'p-1', scopeType: 'household', scopeId: 'hh-1' })
    expect(del).toHaveBeenCalledTimes(1)
  })

  it('switch on, hold: refused with LEGAL_HOLD_ACTIVE and nothing deleted', async () => {
    isHeld.mockResolvedValue(true)
    const err = await run(hold).catch((e) => e)
    expect(err).toBeInstanceOf(LegalHoldActiveError)
    expect(err.code).toBe('LEGAL_HOLD_ACTIVE')
    expect(del).not.toHaveBeenCalled()
  })

  it('switch on, lookup fails: nothing deleted and a temporarily-unavailable error (fail closed)', async () => {
    isHeld.mockRejectedValue(new Error('db down'))
    await expect(run(hold)).rejects.toBeInstanceOf(PolicyCheckUnavailableError)
    expect(del).not.toHaveBeenCalled()
  })

  it('switch on but the cooperative is unknown: nothing deleted (fail closed)', async () => {
    await expect(run({ port: { isHeld }, htxId: '' })).rejects.toBeInstanceOf(PolicyCheckUnavailableError)
    expect(del).not.toHaveBeenCalled()
  })
})

describe('order of the checks', () => {
  it('an existing refusal (not found, active lot link) still answers first and no hold is asked', async () => {
    parcelPort.countActiveLotLinks.mockResolvedValue(2)
    await expect(parcel(hold)).rejects.toThrow('không thể xóa')
    expect(isHeld).not.toHaveBeenCalled()
    journalPort.findById.mockResolvedValue({ id: 'e1', household_id: 'hh-1', status: 'APPROVED' })
    await expect(journal(hold)).rejects.toThrow('Only draft/pending')
    expect(isHeld).not.toHaveBeenCalled()
  })

  it('a row without a household is checked on the cooperative scope', async () => {
    isHeld.mockResolvedValue(false)
    journalPort.findById.mockResolvedValue({ id: 'e1', household_id: null, status: 'DRAFT' })
    await new DeleteJournalEntryUseCase(journalPort as never, hold).execute('e1')
    expect(isHeld).toHaveBeenCalledWith({ htxId: 'p-1', scopeType: 'htx', scopeId: '*' })
  })
})
