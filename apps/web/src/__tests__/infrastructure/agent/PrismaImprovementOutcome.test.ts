/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { PrismaImprovementRepository } from '@/infrastructure/db/agent/PrismaImprovementRepository'
import { logger } from '@/lib/logger'

// Two separate clients: the plain one (`prisma.$queryRaw`) and the transaction's (`tx.$queryRaw`), so a statement issued on the wrong one is seen.
const plainQuery = jest.fn()
const txQuery = jest.fn()
const txExecute = jest.fn()
const transaction = jest.fn()

jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))
jest.mock('@/infrastructure/db/prisma.client', () => ({
  prisma: {
    $queryRaw: (...args: unknown[]) => plainQuery(...args),
    $transaction: (fn: (tx: unknown) => unknown) => transaction(fn),
  },
}))

const AT = new Date('2026-12-04T03:00:00Z')
const row = { id: 'imp-1', htx_code: 'TC', week: '2026-11-30', kind: 'setting', metric_key: 'm', title_vi: 't', rationale_vi: 'r', baseline: 0.5, evidence: {}, proposal_id: 'prop-1', status: 'adopted', decided_by: 'u1', adopted_at: AT, effect: {}, template: null, created_at: AT }
const sqlOf = (call: unknown[]) => (call[0] as string[]).join('?').replace(/\s+/g, ' ')

/** The transaction answers in order: the improvement update (RETURNING id, proposal_id, effect), then the proposal update. The plain client answers findById. */
function script(improvement: { proposal_id: string | null; effect: Record<string, unknown> } | null, proposal: { id: string }[] | Error = [{ id: 'prop-1' }]) {
  plainQuery.mockResolvedValueOnce([row])
  txQuery.mockResolvedValueOnce(improvement ? [{ id: 'imp-1', ...improvement }] : [])
  if (proposal instanceof Error) txQuery.mockRejectedValueOnce(proposal)
  else txQuery.mockResolvedValueOnce(proposal)
}
const verdict = (v: string) => ({ value: 1, verdict: v, at: AT.toISOString() })
const isOutcomeUpdate = (call: unknown[]) => sqlOf(call).includes('UPDATE platform.agent_proposals SET outcome_status =')

describe('PrismaImprovementRepository.recordEffect sets the outcome of the linked proposal (Wave 5 S7)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    plainQuery.mockReset()
    txQuery.mockReset()
    transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn({ $executeRaw: txExecute, $queryRaw: txQuery }))
  })
  const run = (after: '2w' | '4w' = '2w', v: 'helped' | 'no_effect' | 'drop' = 'helped') => new PrismaImprovementRepository().recordEffect('TC', 'imp-1', after, { value: 1, verdict: v, at: AT })

  // Product change that turns this red: the verdict no longer reaches the proposal, it maps to another outcome, or it is issued outside the effect's transaction.
  it('the verdict sets the proposal outcome, issued on the transaction client and never on the plain one', async () => {
    for (const [v, outcome] of [['helped', 'verified_achieved'], ['no_effect', 'verified_no_effect'], ['drop', 'rework_required']] as const) {
      plainQuery.mockReset(); txQuery.mockReset(); transaction.mockClear()
      script({ proposal_id: 'prop-1', effect: { after_2w: verdict(v) } })
      expect(await run('2w', v)).toBe('ok')
      expect(transaction).toHaveBeenCalledTimes(1)
      const update = txQuery.mock.calls[1]
      expect(isOutcomeUpdate(update)).toBe(true)
      expect(update.slice(1)).toEqual([outcome, 'prop-1', 'TC'])
      // The plain client only read the improvement; nothing was written through it.
      expect(plainQuery).toHaveBeenCalledTimes(1)
      expect(plainQuery.mock.calls.some(isOutcomeUpdate)).toBe(false)
    }
  })

  // Product change that turns this red: the proposal is looked up without the cooperative, so another cooperative's proposal could be written.
  it('the outcome update is scoped by cooperative and by an executed proposal', async () => {
    script({ proposal_id: 'prop-1', effect: { after_2w: verdict('helped') } })
    await run()
    expect(sqlOf(txQuery.mock.calls[1])).toMatch(/WHERE id = \?::uuid AND htx_code = \? AND status = 'executed'/)
  })

  // Product change that turns this red: the outcome follows the 2-week point when a 4-week point exists.
  it('the outcome follows the latest measurement point that exists: the 4-week verdict over the 2-week one', async () => {
    script({ proposal_id: 'prop-1', effect: { after_2w: verdict('helped'), after_4w: verdict('drop') } })
    await run('4w', 'drop')
    expect(txQuery.mock.calls[1].slice(1)[0]).toBe('rework_required')
    txQuery.mockReset(); plainQuery.mockReset()
    script({ proposal_id: 'prop-1', effect: { after_2w: verdict('no_effect') } })
    await run('2w', 'no_effect')
    expect(txQuery.mock.calls[1].slice(1)[0]).toBe('verified_no_effect')
  })

  // Product change that turns this red: a 2-week verdict arriving after the 4-week one is accepted and moves the outcome back, instead of being refused as a conflict.
  it('a 2-week verdict after the 4-week one is the existing conflict (the improvement is already measured): nothing is written, the outcome included', async () => {
    script(null)
    expect(await run('2w', 'helped')).toBe('conflict')
    expect(txQuery).toHaveBeenCalledTimes(1) // the guarded improvement update only
    expect(txQuery.mock.calls.some(isOutcomeUpdate)).toBe(false)
    expect(sqlOf(txQuery.mock.calls[0])).toContain("status = 'adopted' AND NOT (effect ? ?::text)")
  })

  // Product change that turns this red: a repeated verdict changes the effect or the outcome instead of being the existing conflict.
  it('a repeated key is the existing conflict and changes nothing, the outcome included', async () => {
    script(null)
    expect(await run()).toBe('conflict')
    expect(plainQuery).toHaveBeenCalledTimes(1) // findById
    expect(txQuery).toHaveBeenCalledTimes(1) // the guarded improvement update; no proposal update
  })

  // Product change that turns this red: an improvement without a proposal link starts failing, warning, or writing an outcome.
  it('an improvement with no linked proposal keeps its effect, writes no outcome and warns of nothing', async () => {
    plainQuery.mockResolvedValueOnce([{ ...row, proposal_id: null }])
    txQuery.mockResolvedValueOnce([{ id: 'imp-1', proposal_id: null, effect: { after_2w: verdict('helped') } }])
    expect(await run()).toBe('ok')
    expect(txQuery).toHaveBeenCalledTimes(1)
    expect(logger.warn).not.toHaveBeenCalled()
  })

  // Product change that turns this red: a link to a foreign or unexecuted proposal fails the record, goes silent, or logs more than ids.
  it('a linked proposal that is foreign or not executed keeps the effect, changes 0 rows and warns once with ids only', async () => {
    script({ proposal_id: 'prop-1', effect: { after_2w: verdict('helped') } }, [])
    expect(await run()).toBe('ok')
    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(logger.warn).toHaveBeenCalledWith(expect.any(String), { htx_code: 'TC', improvement_id: 'imp-1', proposal_id: 'prop-1' })
  })

  // Product change that turns this red: a failed outcome update is swallowed. The rollback itself is Postgres's; this shows only that the error leaves the transaction callback.
  it('an outcome update that throws rejects the call from inside the transaction callback (Postgres then rolls the effect back; proved on Postgres, not here)', async () => {
    script({ proposal_id: 'prop-1', effect: { after_2w: verdict('helped') } }, new Error('db down'))
    await expect(run()).rejects.toThrow('db down')
  })

  it('an improvement that does not exist is not_found and nothing else is read or written', async () => {
    plainQuery.mockResolvedValueOnce([])
    expect(await run()).toBe('not_found')
    expect(transaction).not.toHaveBeenCalled()
  })
})
