/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with platform/postgres/init/*.sql and the Prisma migrations applied, and only when
// PROPOSAL_POLICY_TEST_DATABASE_URL is set (scripts/db-integration.sh sets it; this suite shares that variable). Cooperatives carry a per-run
// suffix and every row it adds is deleted. Wave 5 S7 (WP21-02): the SQL of the three agent figures and the outcome write of an improvement.

export {}

const url = process.env.PROPOSAL_POLICY_TEST_DATABASE_URL
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('PROPOSAL_POLICY_TEST_DATABASE_URL must point at 127.0.0.1 or localhost')
}
const maybe = url ? describe : describe.skip

maybe('agent outcome metrics on real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let source: import('@/infrastructure/db/metrics/PrismaMetricSource').PrismaMetricSource
  let improvements: import('@/infrastructure/db/agent/PrismaImprovementRepository').PrismaImprovementRepository
  let proposals: import('@/infrastructure/db/agent/PrismaProposalRepository').PrismaProposalRepository
  let humanKind: string
  const suffix = String(Date.now()).slice(-6)
  const HTX = `OA${suffix}`
  const OTHER = `OB${suffix}`
  let htxId = ''
  const FROM = new Date(Date.now() - 10 * 24 * 3600 * 1000)
  const TO = new Date(Date.now() + 24 * 3600 * 1000)
  const inWindow = new Date(Date.now() - 2 * 24 * 3600 * 1000)
  let seq = 0

  beforeAll(async () => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    const { PrismaMetricSource } = require('@/infrastructure/db/metrics/PrismaMetricSource')
    const { PrismaImprovementRepository } = require('@/infrastructure/db/agent/PrismaImprovementRepository')
    source = new PrismaMetricSource()
    improvements = new PrismaImprovementRepository()
    proposals = new (require('@/infrastructure/db/agent/PrismaProposalRepository').PrismaProposalRepository)()
    humanKind = require('@/application/agent/action-catalog').humanRequestKinds()[0]
    htxId = (await prisma.htxProfile.create({ data: { name: 'HTX outcome metrics', address: 'x', crop_types: [], htx_code: HTX } })).id
    await prisma.htxProfile.create({ data: { name: 'HTX outcome other', address: 'x', crop_types: [], htx_code: OTHER } })
  })
  afterAll(async () => {
    await clean()
    await prisma.htxProfile.deleteMany({ where: { htx_code: { in: [HTX, OTHER] } } })
    await prisma.$disconnect()
  })
  beforeEach(clean)

  async function clean() {
    await prisma.$executeRawUnsafe('DELETE FROM platform.improvements WHERE htx_code IN ($1, $2)', HTX, OTHER)
    await prisma.$executeRawUnsafe('DELETE FROM platform.agent_proposals WHERE htx_code IN ($1, $2)', HTX, OTHER)
    await prisma.$executeRawUnsafe('DELETE FROM platform.agent_runs WHERE htx_code IN ($1, $2)', HTX, OTHER)
  }

  type P = { htx?: string; agent?: string; kind?: string; status?: string; origin?: string; channel?: string | null; decided?: Date | null; exec?: string | null; outcome?: string | null; executedAt?: Date | null; expires?: Date }
  const proposal = async (p: P = {}) => {
    seq += 1
    const rows = await prisma.$queryRawUnsafe<{ id: string }[]>(
      `INSERT INTO platform.agent_proposals (htx_code, agent, kind, payload, reason_vi, evidence, risk, status, origin, dedupe_key, expires_at, decided_at, decision_channel, execution_status, outcome_status, executed_at)
       VALUES ($1, $2, $3, '{}'::jsonb, 'r', '{}'::jsonb, 'low', $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id::text AS id`,
      p.htx ?? HTX, p.agent ?? 'field-watch', p.kind ?? 'notification.households', p.status ?? 'executed', p.origin ?? 'agent', `d-${suffix}-${seq}`, p.expires ?? inWindow,
      p.decided === undefined ? inWindow : p.decided, p.channel === undefined ? 'web' : p.channel, p.exec === undefined ? 'executed_ok' : p.exec, p.outcome ?? null, p.executedAt === undefined ? inWindow : p.executedAt)
    return rows[0].id
  }
  const run = (p: { htx?: string; agent?: string; status?: string; cost?: number | null; costStatus?: string | null; finished?: Date | null } = {}) =>
    prisma.$executeRawUnsafe(
      `INSERT INTO platform.agent_runs (htx_code, agent, trigger, status, finished_at, cost_estimate, cost_status) VALUES ($1, $2, 'manual', $3, $4, $5, $6)`,
      p.htx ?? HTX, p.agent ?? 'field-watch', p.status ?? 'ok', p.finished === undefined ? inWindow : p.finished, p.cost === undefined ? null : p.cost, p.costStatus === undefined ? null : p.costStatus)

  const improvement = async (proposalId: string | null, htx = HTX) => {
    seq += 1
    const created = await improvements.insertIfNew({ htxCode: htx, week: '2026-11-30', kind: 'setting', metricKey: `m-${suffix}-${seq}`, titleVi: 't', rationaleVi: 'r', baseline: 0.5, evidence: {}, template: null })
    const id = created!.id
    if (proposalId) {
      await improvements.linkProposal(htx, id, proposalId)
      // The product's own path moves a proposed improvement to adopted when its proposal is decided.
      await improvements.settleProposal(htx, proposalId, { status: 'adopted', decidedBy: 'u1', adoptedAt: new Date() })
    } else {
      // No proposal to settle through: an improvement without a link has no product path to adopted here.
      await prisma.$executeRawUnsafe(`UPDATE platform.improvements SET status = 'adopted', decided_by = 'u1', adopted_at = now() WHERE id = $1::uuid`, id)
    }
    return id
  }
  const outcomeOf = async (id: string) => (await prisma.$queryRawUnsafe<{ outcome_status: string | null }[]>('SELECT outcome_status FROM platform.agent_proposals WHERE id = $1::uuid', id))[0].outcome_status
  const entry = (verdict: 'helped' | 'no_effect' | 'drop') => ({ value: 1, verdict, at: new Date() })

  // Red when: a person's draft (origin user), an autopilot decision or a human-request kind enters the agent approval rate, or version 1 starts excluding drafts.
  it('agentDecisions counts the agent origin only; humanDecisions (version 1) keeps counting a person\'s drafts', async () => {
    await proposal({ status: 'approved', exec: null })
    await proposal({ status: 'rejected', exec: 'rejected_by_human' })
    await proposal({ status: 'executed' })
    await proposal({ status: 'approved', origin: 'user', exec: null })
    await proposal({ status: 'approved', origin: 'user', exec: null })
    await proposal({ status: 'executed', channel: 'autopilot' })
    await proposal({ status: 'approved', kind: humanKind, exec: null })
    await proposal({ htx: OTHER, status: 'approved', exec: null })
    expect(await source.agentDecisions(htxId, FROM, TO)).toEqual({ decided: 3, approved: 2 })
    expect(await source.humanDecisions(htxId, FROM, TO)).toEqual({ decided: 5, approved: 4 })
  })

  // Red when: a failed, stale or expired proposal leaves the denominator, a rejected or never-run one enters it, or a failed one counts as a success.
  it('agentExecutions: only executed_ok is a success; failed, stale, expired and bookkeeping are in the denominator; rejected, user drafts and other cooperatives are out', async () => {
    await proposal({ exec: 'executed_ok' })
    await proposal({ exec: 'executed_ok' })
    await proposal({ status: 'failed', exec: 'exec_failed' })
    // A real stale row: made while proposed, marked by the product's own markStale (which leaves decided_at NULL), so it enters by its expiry time.
    const stale = await proposal({ status: 'proposed', exec: null, decided: null, channel: null, executedAt: null })
    expect(await proposals.markStale(HTX, stale)).toBe(true)
    // The same, whose expiry is after the window: not in this window.
    const lateStale = await proposal({ status: 'proposed', exec: null, decided: null, channel: null, executedAt: null, expires: new Date(TO.getTime() + 3 * 24 * 3600 * 1000) })
    expect(await proposals.markStale(HTX, lateStale)).toBe(true)
    await proposal({ status: 'expired', exec: 'expired', decided: null })
    await proposal({ exec: 'bookkeeping_pending' })
    await proposal({ status: 'rejected', exec: 'rejected_by_human' })
    await proposal({ origin: 'user', exec: 'executed_ok' })
    await proposal({ htx: OTHER, exec: 'executed_ok' })
    await proposal({ exec: 'executed_ok', decided: new Date(Date.now() - 40 * 24 * 3600 * 1000) })
    expect(await source.agentExecutions(htxId, FROM, TO)).toEqual({ run: 6, ok: 2 })
  })

  // Red when: an unknown cost is summed as 0 without being counted, a running run's cost is summed, or the achieved count is windowed by the execution time
  // instead of the latest verdict, counts a failed, unverified, user-origin or foreign-cooperative outcome, or counts a proposal twice.
  it('agentCostAndOutcomes: the sum of known costs, the unknown runs apart, and achieved by the time of the latest verdict', async () => {
    await run({ cost: 1.5, costStatus: 'measured' })
    await run({ cost: 0.5, costStatus: 'measured' })
    await run({ cost: null, costStatus: 'unknown' })
    await run({ status: 'running', finished: null, cost: 9, costStatus: null })
    await run({ htx: OTHER, cost: 7, costStatus: 'measured' })
    await run({ agent: 'assistant', cost: 3, costStatus: 'measured' })
    const day = 24 * 3600 * 1000
    const before = new Date(TO.getTime() - 40 * day)
    const after = new Date(TO.getTime() + 2 * day)
    // The verdict is written through recordEffect; `at` is the time of the measurement.
    const judged = async (p: P, steps: { after: '2w' | '4w'; verdict: 'helped' | 'no_effect' | 'drop'; at: Date }[], htx = HTX) => {
      const id = await proposal({ ...p, status: p.status ?? 'executed' })
      const imp = await improvement(id, htx)
      for (const st of steps) await improvements.recordEffect(htx, imp, st.after, { value: 1, verdict: st.verdict, at: st.at })
      return id
    }
    // Counts: executed 40 days before the end, its verdict inside the window.
    await judged({ executedAt: before }, [{ after: '2w', verdict: 'helped', at: inWindow }])
    // Counts under its agent only.
    await judged({ agent: 'assistant' }, [{ after: '2w', verdict: 'helped', at: inWindow }])
    // Does not count: executed inside the window, its verdict after the end of it.
    await judged({}, [{ after: '2w', verdict: 'helped', at: after }])
    // Does not count: a 2-week helped inside the window followed by a 4-week drop (outcome rework_required).
    await judged({}, [{ after: '2w', verdict: 'helped', at: inWindow }, { after: '4w', verdict: 'drop', at: inWindow }])
    // Does not count: no effect, failed execution (no outcome is written for it), a person's request.
    await judged({}, [{ after: '2w', verdict: 'no_effect', at: inWindow }])
    await judged({ status: 'failed', exec: 'exec_failed' }, [{ after: '2w', verdict: 'helped', at: inWindow }])
    await judged({ origin: 'user' }, [{ after: '2w', verdict: 'helped', at: inWindow }])
    // Does not count: another cooperative's proposal.
    await judged({ htx: OTHER }, [{ after: '2w', verdict: 'helped', at: inWindow }], OTHER)
    // `platform.improvements.proposal_id` is UNIQUE, so two improvements on one proposal cannot exist: the EXISTS in the statement never sees a proposal twice.
    // The cooperative scope: linkProposal does not check the cooperative of the proposal, so the product can link an improvement to a proposal of another one.
    // The two outcome rows below are written by hand (recordEffect refuses to write an outcome across cooperatives, which is pinned in the next describe):
    // a verified_achieved proposal of HTX whose only improvement belongs to OTHER, and one of OTHER whose only improvement belongs to HTX. Both verdicts are inside the window.
    const otherId = (await prisma.htxProfile.findFirstOrThrow({ where: { htx_code: OTHER } })).id
    const mineLinkedAway = await proposal({ outcome: 'verified_achieved' })
    await improvements.recordEffect(OTHER, await improvement(mineLinkedAway, OTHER), '2w', { value: 1, verdict: 'helped', at: inWindow })
    const theirsLinkedAway = await proposal({ htx: OTHER, outcome: 'verified_achieved' })
    await improvements.recordEffect(HTX, await improvement(theirsLinkedAway, HTX), '2w', { value: 1, verdict: 'helped', at: inWindow })
    // Counted: the 40-days-ago proposal (field-watch) and the assistant one. Not counted: every other fixture above and the two cross-linked rows, for either cooperative.
    expect(await source.agentCostAndOutcomes(htxId, 'htx', FROM, TO)).toEqual({ costUsd: '5.0000', unknownCostRuns: 1, achieved: 2 })
    expect(await source.agentCostAndOutcomes(htxId, 'agent:field-watch', FROM, TO)).toEqual({ costUsd: '2.0000', unknownCostRuns: 1, achieved: 1 })
    expect(await source.agentCostAndOutcomes(htxId, 'agent:assistant', FROM, TO)).toEqual({ costUsd: '3.0000', unknownCostRuns: 0, achieved: 1 })
    // OTHER counts only its own judged proposal (the `judged({ htx: OTHER })` fixture above), never the one linked to an improvement of HTX.
    expect((await source.agentCostAndOutcomes(otherId, 'htx', FROM, TO)).achieved).toBe(1)
  })

  describe('recordEffect sets the outcome of the linked proposal', () => {
    // Red when: the verdict no longer reaches the proposal, or the latest measurement point stops deciding.
    it('maps the verdict, follows the latest point, and a repeated key changes nothing', async () => {
      const p = await proposal({ exec: 'executed_ok' })
      const id = await improvement(p)
      expect(await improvements.recordEffect(HTX, id, '2w', entry('helped'))).toBe('ok')
      expect(await outcomeOf(p)).toBe('verified_achieved')
      expect(await improvements.recordEffect(HTX, id, '2w', entry('drop'))).toBe('conflict')
      expect(await outcomeOf(p)).toBe('verified_achieved')
      expect(await improvements.recordEffect(HTX, id, '4w', entry('drop'))).toBe('ok')
      expect(await outcomeOf(p)).toBe('rework_required')
      expect(await improvements.recordEffect(HTX, id, '4w', entry('helped'))).toBe('conflict')
      expect(await outcomeOf(p)).toBe('rework_required')
    })

    // Red when: a 2-week verdict arriving after the 4-week one is accepted and moves the effect or the outcome back.
    it('a 2-week verdict after the 4-week one is a conflict: the effect and the outcome stay as the 4-week verdict left them', async () => {
      const p = await proposal({ exec: 'executed_ok' })
      const id = await improvement(p)
      expect(await improvements.recordEffect(HTX, id, '4w', entry('drop'))).toBe('ok')
      expect(await outcomeOf(p)).toBe('rework_required')
      expect(await improvements.recordEffect(HTX, id, '2w', entry('helped'))).toBe('conflict')
      expect(await outcomeOf(p)).toBe('rework_required')
      const effect = (await prisma.$queryRawUnsafe<{ effect: Record<string, unknown> }[]>('SELECT effect FROM platform.improvements WHERE id = $1::uuid', id))[0].effect
      expect(Object.keys(effect)).toEqual(['after_4w'])
    })

    // Red when: an improvement without a link fails, or a verdict on a link to another cooperative's proposal writes into that proposal.
    it('no link keeps the effect; a link to another cooperative\'s proposal keeps the effect and leaves that proposal untouched; so does a linked proposal that was not executed (a missing one cannot be linked: the foreign key)', async () => {
      const none = await improvement(null)
      expect(await improvements.recordEffect(HTX, none, '2w', entry('helped'))).toBe('ok')
      const foreign = await proposal({ htx: OTHER, exec: 'executed_ok' })
      const linkedForeign = await improvement(foreign)
      expect(await improvements.recordEffect(HTX, linkedForeign, '2w', entry('helped'))).toBe('ok')
      expect(await outcomeOf(foreign)).toBeNull()
      const effect = (await prisma.$queryRawUnsafe<{ effect: Record<string, unknown> }[]>('SELECT effect FROM platform.improvements WHERE id = $1::uuid', linkedForeign))[0].effect
      expect(Object.keys(effect)).toEqual(['after_2w'])
      // A proposal that is not executed does not get an outcome either.
      const open = await proposal({ status: 'approved', exec: null, executedAt: null })
      const linkedOpen = await improvement(open)
      expect(await improvements.recordEffect(HTX, linkedOpen, '2w', entry('helped'))).toBe('ok')
      expect(await outcomeOf(open)).toBeNull()
    })
  })
})
