// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { AcceptorResolver } from '@/application/agent/staff/AcceptorResolver'
import { PolicyCheckUnavailableError } from '@/domain/errors'

const user = (id: string, role: string) => ({ kind: 'user', ref: `user:${id}`, name: id, role })

function build(owner: { accountableUserId: string; backupUserId: string | null } | null, active: Record<string, string[]>) {
  const owners = { find: jest.fn().mockResolvedValue(owner) }
  const directory = {
    usersStrictWithRoles: jest.fn(async (_htx: string, roles: string[]) => roles.flatMap((r) => (active[r] ?? []).map((id) => user(id, r)))),
  }
  return { owners, directory, resolver: new AcceptorResolver(owners as never, directory as never) }
}

describe('AcceptorResolver (who is A now)', () => {
  test('the active owner is the only acceptor', async () => {
    const { resolver, owners } = build({ accountableUserId: 'm1', backupUserId: 'm3' }, { manager: ['m1', 'm2', 'm3'] })
    await expect(resolver.resolve('TC', 'S7')).resolves.toEqual({ userIds: ['m1'], degraded: false })
    expect(owners.find).toHaveBeenCalledWith('TC', 'S7')
  })

  test('an inactive owner is replaced by the backup, one person again', async () => {
    const { resolver } = build({ accountableUserId: 'gone', backupUserId: 'm3' }, { manager: ['m1', 'm3'] })
    await expect(resolver.resolve('TC', 'S7')).resolves.toEqual({ userIds: ['m3'], degraded: false })
  })

  test('with neither active, any active manager stands in and the state is degraded', async () => {
    const { resolver } = build({ accountableUserId: 'gone', backupUserId: 'also-gone' }, { manager: ['m1', 'm2'] })
    await expect(resolver.resolve('TC', 'S7')).resolves.toEqual({ userIds: ['m1', 'm2'], degraded: true })
  })

  test('no owner row, or a task that is not a pilot step, goes to the managers (degraded) and asks no owner row', async () => {
    const none = build(null, { manager: ['m1'] })
    await expect(none.resolver.resolve('TC', 'S7')).resolves.toEqual({ userIds: ['m1'], degraded: true })
    const plain = build({ accountableUserId: 'm1', backupUserId: null }, { manager: ['m2'] })
    await expect(plain.resolver.resolve('TC', null)).resolves.toEqual({ userIds: ['m2'], degraded: true })
    expect(plain.owners.find).not.toHaveBeenCalled()
  })

  test('an owner who no longer holds the role of the step (not in the directory for that role) does not count', async () => {
    const { resolver } = build({ accountableUserId: 'a1', backupUserId: null }, { accountant: ['a1'], manager: ['m1'] })
    // S7 is accepted by a manager: a1 is an accountant, so the owner row is inactive for this step
    await expect(resolver.resolve('TC', 'S7')).resolves.toEqual({ userIds: ['m1'], degraded: true })
  })

  test('the directory failing is an error, never an empty yes', async () => {
    const { resolver, directory } = build({ accountableUserId: 'm1', backupUserId: null }, {})
    directory.usersStrictWithRoles.mockRejectedValue(new PolicyCheckUnavailableError())
    await expect(resolver.resolve('TC', 'S7')).rejects.toBeInstanceOf(PolicyCheckUnavailableError)
  })
})
