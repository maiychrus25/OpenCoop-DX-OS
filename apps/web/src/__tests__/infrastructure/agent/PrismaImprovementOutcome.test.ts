/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { PrismaImprovementRepository } from '@/infrastructure/db/agent/PrismaImprovementRepository'
import { logger } from '@/lib/logger'

const queryRaw = jest.fn()
const executeRaw = jest.fn()
const transaction = jest.fn()

jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))
jest.mock('@/infrastructure/db/prisma.client', () => ({
  prisma: {
    $queryRaw: (...args: unknown[]) => queryRaw(...args),
    $executeRaw: (...args: unknown[]) => executeRaw(...args),
    $transaction: (fn: (tx: unknown) => unknown) => transaction(fn),
  },
}))

const AT = new Date('2026-12-04T03:00:00Z')
const row = { id: 'imp-1', htx_code: 'TC', week: '2026-11-30', kind: 'setting', metric_key: 'm', title_vi: 't', rationale_vi: 'r', baseline: 0.5, evidence: {}, proposal_id: 'prop-1', status: 'adopted', decided_by: 'u1', adopted_at: AT, effect: {}, template: null, created_at: AT }
const sqlOf = (call: unknown[]) => (call[0] as string[]).join('?').replace(/\s+/g, ' ')

/** queryRaw answers in order: findById, the improvement update (RETURNING id, proposal_id, effect), then the proposal update. */
function script(improvement: { proposal_id: string | null; effect: Record<string, unknown> } | null, proposal: { id: string }[] | Error = [{ id: 'prop-1' }]) {
  queryRaw.mockResolvedValueOnce([row])
  queryRaw.mockResolvedValueOnce(improvement ? [{ id: 'imp-1', ...improvement }] : [])
  if (proposal instanceof Error) queryRaw.mockRejectedValueOnce(proposal)
  else queryRaw.mockResolvedValueOnce(proposal)
}
const verdict = (v: string) => ({ value: 1, verdict: v, at: AT.toISOString() })

describe('PrismaImprovementRepository.recordEffect sets the outcome of the linked proposal (Wave 5 S7)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    queryRaw.mockReset()
    transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn({ $executeRaw: executeRaw, $queryRaw: queryRaw }))
  })
  const run = (after: '2w' | '4w' = '2w', v: 'helped' | 'no_effect' | 'drop' = 'helped') => new PrismaImprovementRepository().recordEffect('TC', 'imp-1', after, { value: 1, verdict: v, at: AT })

  // Product change that turns this red: the verdict no longer reaches the proposal, or it maps to another outcome, or it is written outside the effect's transaction.
  it('the verdict sets the proposal outcome, in the same transaction as the effect', async () => {
    for (const [v, outcome] of [['helped', 'verified_achieved'], ['no_effect', 'verified_no_effect'], ['drop', 'rework_required']] as const) {
      queryRaw.mockReset(); transaction.mockClear()
      script({ proposal_id: 'prop-1', effect: { after_2w: verdict(v) } })
      expect(await run('2w', v)).toBe('ok')
      // One transaction holds both updates: the improvement's and the proposal's.
      expect(transaction).toHaveBeenCalledTimes(1)
      const update = queryRaw.mock.calls[2]
      expect(sqlOf(update)).toContain('UPDATE platform.agent_proposals SET outcome_status =')
      expect(update.slice(1)).toEqual([outcome, 'prop-1', 'TC'])
    }
  })

  // Product change that turns this red: the proposal is looked up without the cooperative, so another cooperative's proposal could be written.
  it('the outcome update is scoped by cooperative and by an executed proposal', async () => {
    script({ proposal_id: 'prop-1', effect: { after_2w: verdict('helped') } })
    await run()
    expect(sqlOf(queryRaw.mock.calls[2])).toMatch(/WHERE id = \?::uuid AND htx_code = \? AND status = 'executed'/)
  })

  // Product change that turns this red: the outcome follows the last write instead of the latest measurement point, or the later point loses to an earlier one.
  it('the outcome follows the latest measurement point that exists, whatever the order of the writes', async () => {
    script({ proposal_id: 'prop-1', effect: { after_2w: verdict('helped'), after_4w: verdict('drop') } })
    await run('4w', 'drop')
    expect(queryRaw.mock.calls[2].slice(1)[0]).toBe('rework_required')
    // A two-week verdict written after the four-week one exists (late arrival) does not move the outcome back.
    queryRaw.mockReset()
    script({ proposal_id: 'prop-1', effect: { after_2w: verdict('helped'), after_4w: verdict('drop') } })
    await run('2w', 'helped')
    expect(queryRaw.mock.calls[2].slice(1)[0]).toBe('rework_required')
    // With only the two-week point, that one stands.
    queryRaw.mockReset()
    script({ proposal_id: 'prop-1', effect: { after_2w: verdict('no_effect') } })
    await run('2w', 'no_effect')
    expect(queryRaw.mock.calls[2].slice(1)[0]).toBe('verified_no_effect')
  })

  // Product change that turns this red: a repeated verdict changes the effect or the outcome instead of being the existing conflict.
  it('a repeated key is the existing conflict and changes nothing, the outcome included', async () => {
    script(null)
    expect(await run()).toBe('conflict')
    expect(queryRaw).toHaveBeenCalledTimes(2) // findById and the guarded improvement update; no proposal update
  })

  // Product change that turns this red: an improvement without a proposal link starts failing, warning, or writing an outcome.
  it('an improvement with no linked proposal keeps its effect, writes no outcome and warns of nothing', async () => {
    queryRaw.mockResolvedValueOnce([{ ...row, proposal_id: null }])
    queryRaw.mockResolvedValueOnce([{ id: 'imp-1', proposal_id: null, effect: { after_2w: verdict('helped') } }])
    expect(await run()).toBe('ok')
    expect(queryRaw).toHaveBeenCalledTimes(2)
    expect(logger.warn).not.toHaveBeenCalled()
  })

  // Product change that turns this red: a link to a missing or foreign proposal fails the manager's verdict, goes silent, or logs more than ids.
  it('a link to a missing or foreign proposal keeps the effect, changes 0 rows and warns once with ids only', async () => {
    script({ proposal_id: 'prop-1', effect: { after_2w: verdict('helped') } }, [])
    expect(await run()).toBe('ok')
    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(logger.warn).toHaveBeenCalledWith(expect.any(String), { htx_code: 'TC', improvement_id: 'imp-1', proposal_id: 'prop-1' })
  })

  // Product change that turns this red: a failed outcome update is swallowed, so the effect is kept without its outcome (the transaction must roll both back).
  it('an outcome update that throws fails the call, so the transaction rolls the effect back with it', async () => {
    script({ proposal_id: 'prop-1', effect: { after_2w: verdict('helped') } }, new Error('db down'))
    await expect(run()).rejects.toThrow('db down')
  })

  it('an improvement that does not exist is not_found and nothing else is read or written', async () => {
    queryRaw.mockResolvedValueOnce([])
    expect(await run()).toBe('not_found')
    expect(transaction).not.toHaveBeenCalled()
  })
})
