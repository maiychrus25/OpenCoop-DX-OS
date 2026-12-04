/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { appActionCatalog } from '@/application/agent/app-actions/default-app-actions'
import { ListProposalsUseCase } from '@/application/agent/ListProposalsUseCase'
import type { Proposal } from '@/domain/agent/proposal'

const def = (kind: string, approverRoles: string[]) => ({ kind, approverRoles })
const p = (kind: string) => ({ id: kind, kind }) as unknown as Proposal

describe('ListProposalsUseCase', () => {
  const repo = { list: jest.fn(async (_htx: string, _filter: unknown) => [p('journal.approve')]) }

  beforeEach(() => {
    repo.list.mockClear()
    jest.spyOn(appActionCatalog, 'ensure').mockResolvedValue(undefined)
    jest.spyOn(appActionCatalog, 'listFor').mockReturnValue([
      def('app.ledger.settlement.draft', ['accountant', 'manager']),
      def('app.farm.note.add', ['manager', 'officer']),
    ] as never)
  })
  afterEach(() => jest.restoreAllMocks())

  it('gives a manager the whole inbox, with no kind filter', async () => {
    await new ListProposalsUseCase(repo).execute('TC', { view: 'open', role: 'manager', limit: 100 })
    expect(repo.list).toHaveBeenCalledWith('TC', { statuses: ['proposed'], kind: undefined, limit: 100 })
  })

  it('filters an accountant by kind in SQL, so newer rows of other kinds cannot hide an older money item', async () => {
    await new ListProposalsUseCase(repo).execute('TC', { view: 'open', role: 'accountant' })
    expect(repo.list).toHaveBeenCalledTimes(1)
    expect(repo.list).toHaveBeenCalledWith('TC', { statuses: ['proposed'], kind: undefined, kinds: ['staff.task.self', 'app.ledger.settlement.draft'], limit: 100 })
    // staff.task.self (WP06-02) lists accountant as an approver, so an accountant can turn their own note into a task; it is the only built-in kind they see.
  })

  it('gives an accountant no installed-action kind when no installed action lists accountant: only the built-in staff.task.self (WP06-02)', async () => {
    jest.spyOn(appActionCatalog, 'listFor').mockReturnValue([def('app.farm.note.add', ['manager'])] as never)
    await new ListProposalsUseCase(repo).execute('TC', { view: 'open', role: 'accountant' })
    expect(repo.list).toHaveBeenCalledWith('TC', { statuses: ['proposed'], kind: undefined, kinds: ['staff.task.self'], limit: 100 })
  })
})
