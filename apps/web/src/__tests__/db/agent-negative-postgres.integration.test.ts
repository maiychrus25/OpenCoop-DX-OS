/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// WP19-03 (N1, N10) on a real Postgres. Runs against a throwaway Postgres with platform/postgres/init/*.sql applied (and the Prisma
// migrations), and only when PROPOSAL_POLICY_TEST_DATABASE_URL is set (scripts/db-integration.sh sets it; this suite shares that
// variable). Cooperatives carry a per-run suffix; the runs, proposals and autopilot rows it adds are deleted (audit and outbox are append-only).

export {}

const url = process.env.PROPOSAL_POLICY_TEST_DATABASE_URL
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('PROPOSAL_POLICY_TEST_DATABASE_URL must point at 127.0.0.1 or localhost')
}
const maybe = url ? describe : describe.skip

maybe('negative cases of the agent layer on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let runs: import('@/infrastructure/db/agent/PrismaAgentRunRepository').PrismaAgentRunRepository
  let repo: import('@/infrastructure/db/agent/PrismaProposalRepository').PrismaProposalRepository
  let autopilot: import('@/infrastructure/db/agent/PrismaAutopilotRepository').PrismaAutopilotRepository
  let Decide: typeof import('@/application/agent/DecideProposalUseCase').DecideProposalUseCase
  let NotFoundError: typeof import('@/domain/errors').NotFoundError
  const suffix = String(Date.now()).slice(-6)
  const HTX_A = `NA${suffix}`
  const HTX_B = `NB${suffix}`
  const HTX_STOP = `NS${suffix}`
  const decision = { userId: 'u1', userName: 'Trưởng', role: 'manager', channel: 'web' as const, note: null, editedPayload: null }
  const tenant = (htxCode: string) => ({ userId: 'u1', role: 'manager' as const, htxCode, htxProfileId: 'h' })
  let seq = 0

  const record = (htxCode: string, extra: object = {}) => {
    seq += 1
    const { evidenceDigest } = require('@/domain/agent/evidence')
    return {
      htxCode, runId: null, agent: 'bulletin', kind: 'notification.internal',
      payload: { template: 'sensor_silent', slots: { parcel_code: 'P-01', sensor: 'soil_moisture', hours: 12 }, subjects: [`s${seq}`] },
      reasonVi: 'x', evidence: { rows: [], sha256: evidenceDigest([]) }, confidence: null, risk: 'low' as const, origin: 'agent' as const,
      requestedBy: null, dedupeKey: `ng${suffix}-${seq}`, subjects: [`s${seq}`], expiresAt: new Date(Date.now() + 3_600_000), ...extra,
    }
  }
  const rowOf = async (id: string) =>
    (await prisma.$queryRaw<{ status: string; decided_at: Date | null; run_at: Date | null; run_claimed_at: Date | null }[]>`
      SELECT status, decided_at, run_at, run_claimed_at FROM platform.agent_proposals WHERE id = ${id}::uuid`)[0]
  const eventsOf = (rowId: string, op: string) =>
    prisma.$queryRaw<{ new_data: Record<string, unknown> }[]>`SELECT new_data FROM audit.events WHERE row_id = ${rowId} AND op = ${op} ORDER BY id`

  beforeAll(() => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    runs = new (require('@/infrastructure/db/agent/PrismaAgentRunRepository').PrismaAgentRunRepository)()
    repo = new (require('@/infrastructure/db/agent/PrismaProposalRepository').PrismaProposalRepository)()
    autopilot = new (require('@/infrastructure/db/agent/PrismaAutopilotRepository').PrismaAutopilotRepository)()
    Decide = require('@/application/agent/DecideProposalUseCase').DecideProposalUseCase
    ;({ NotFoundError } = require('@/domain/errors'))
  })
  afterAll(async () => {
    await prisma.$executeRawUnsafe(`DELETE FROM platform.agent_proposals WHERE htx_code IN ($1, $2, $3)`, HTX_A, HTX_B, HTX_STOP)
    await prisma.$executeRawUnsafe(`DELETE FROM platform.agent_runs WHERE htx_code IN ($1, $2, $3)`, HTX_A, HTX_B, HTX_STOP)
    await prisma.$executeRawUnsafe(`DELETE FROM platform.autopilot WHERE htx_code = $1`, HTX_STOP)
    await prisma.$disconnect()
  })

  // N1. The unit rows (EVIDENCE_NOT_IN_HTX, INVALID_RUN_ID) are in create-proposal.test.ts and internal-agent-routes.test.ts; the
  // refusal of a stale `markExecuted` of another cooperative is in agent-execution-bookkeeping-postgres.integration.test.ts.
  it('run, proposal and decision of HTX B are invisible to HTX A', async () => {
    const runB = await runs.start({ htxCode: HTX_B, agent: 'bulletin', trigger: 'manual', provider: 'replay' })
    const proposalB = (await repo.create(record(HTX_B, { runId: runB.id })))!.id

    // The run: found by its own cooperative, not by the other one.
    expect(await runs.existsForHtx(HTX_B, runB.id)).toBe(true)
    expect(await runs.existsForHtx(HTX_A, runB.id)).toBe(false)

    // The proposal: read by its own cooperative, absent for the other one, whether by id or in the list.
    expect(await repo.findById(HTX_B, proposalB)).toMatchObject({ id: proposalB, htxCode: HTX_B })
    expect(await repo.findById(HTX_A, proposalB)).toBeNull()
    expect((await repo.list(HTX_A, { limit: 100 })).map((p) => p.id)).not.toContain(proposalB)
    expect((await repo.list(HTX_B, { limit: 100 })).map((p) => p.id)).toContain(proposalB)

    // The decision: the claim of the other cooperative matches no row; the use case answers "not found" and runs nothing.
    expect(await repo.claim(HTX_A, proposalB, decision)).toBeNull()
    const execute = jest.fn(async () => ({ ok: true }))
    const useCase = new Decide(repo as never, undefined, execute)
    await expect(useCase.execute({ proposalId: proposalB, tenant: tenant(HTX_A), userName: 'Trưởng', decision: 'approve', channel: 'web' })).rejects.toBeInstanceOf(NotFoundError)
    expect(execute).not.toHaveBeenCalled()
    expect(await rowOf(proposalB)).toMatchObject({ status: 'proposed', decided_at: null })
    expect(await eventsOf(proposalB, 'agent.proposal.approved')).toHaveLength(0)

    // The twin: the same decision by its own cooperative is accepted.
    const outcome = await useCase.execute({ proposalId: proposalB, tenant: tenant(HTX_B), userName: 'Trưởng', decision: 'approve', channel: 'web' })
    expect(outcome.outcome).toBe('executed')
    expect(execute).toHaveBeenCalledTimes(1)
    expect((await rowOf(proposalB)).status).toBe('executed')
  })

  // The daily cap of automatic runs is what the tick passes as the claim limit, so a claim must never take more rows than that.
  // The old SQL (`WHERE id IN (SELECT .. LIMIT n FOR UPDATE SKIP LOCKED)`) over-claimed when the planner ran the limited locking
  // subquery once per outer row as a nested loop semi join: the row this statement had already updated is skipped by the row
  // lock (nodeLockRows.c, TM_SelfModified), so the next row filled the LIMIT again. Planner switches add cost, they do not forbid
  // plans: with the five switches below off, every plan except the nested loop needs a node that is switched off (hash or merge
  // join, a materialised or de-duplicated subquery, a sort), so the planner picks the nested loop; with the heap-order layout
  // below the old statement then over-claims. They are set on the role for this database only, and the pool is closed so the
  // connections the repository opens next pick them up.
  describe('claimDue never takes more than its limit', () => {
    const HTX_CLAIM = `NC${suffix}`
    const planner = ['enable_hashjoin', 'enable_mergejoin', 'enable_material', 'enable_sort', 'enable_hashagg']
    const claimedRows = async () =>
      (await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM platform.agent_proposals WHERE htx_code = ${HTX_CLAIM} AND run_claimed_at IS NOT NULL`)[0].n
    const unclaim = () =>
      prisma.$executeRaw`UPDATE platform.agent_proposals SET run_claimed_at = NULL WHERE htx_code = ${HTX_CLAIM}`
    // The nested loop reads the target table in heap order and the subquery in run_at order; with both orders the same the old
    // statement over-claims every time. Rows are created in run_at order, and a layout that free space made different is redone.
    const createAlignedDueRows = async (count: number) => {
      for (let attempt = 0; attempt < 5; attempt++) {
        const ids: string[] = []
        for (let i = 0; i < count; i++) {
          ids.push((await repo.create(record(HTX_CLAIM, { runAt: new Date(Date.now() - (count - i) * 60_000) })))!.id)
        }
        const heapOrder = (await prisma.$queryRaw<{ id: string }[]>`
          SELECT id::text AS id FROM platform.agent_proposals WHERE htx_code = ${HTX_CLAIM} ORDER BY ctid`).map((r) => r.id)
        if (JSON.stringify(heapOrder) === JSON.stringify(ids)) return ids
        await prisma.$executeRaw`DELETE FROM platform.agent_proposals WHERE htx_code = ${HTX_CLAIM}`
      }
      throw new Error('could not lay the due rows out in run_at order in the heap')
    }
    const setPlanner = async (value: 'off' | null) => {
      // Scoped to this database, so a process that dies before the reset leaves no other database of the role changed.
      const [{ db }] = await prisma.$queryRaw<{ db: string }[]>`SELECT quote_ident(current_database()) AS db`
      for (const name of planner) {
        await prisma.$executeRawUnsafe(
          value ? `ALTER ROLE CURRENT_USER IN DATABASE ${db} SET ${name} = ${value}` : `ALTER ROLE CURRENT_USER IN DATABASE ${db} RESET ${name}`
        )
      }
      await prisma.$disconnect()
    }

    afterAll(async () => {
      await prisma.$executeRaw`DELETE FROM platform.agent_proposals WHERE htx_code = ${HTX_CLAIM}`
    })

    it('a limit of 1 claims one row and a limit of 2 claims two, whatever the planner prefers', async () => {
      await createAlignedDueRows(5)
      try {
        await setPlanner('off')
        // The settings reached the connection the repository uses.
        expect((await prisma.$queryRaw<{ setting: string }[]>`SELECT current_setting('enable_hashjoin') AS setting`)[0].setting).toBe('off')

        const one = await autopilot.claimDue(HTX_CLAIM, 1)
        expect(one).toHaveLength(1)
        expect(await claimedRows()).toBe(1)

        await unclaim()
        const two = await autopilot.claimDue(HTX_CLAIM, 2)
        expect(two).toHaveLength(2)
        expect(await claimedRows()).toBe(2)
      } finally {
        await setPlanner(null)
      }
      // Back to the defaults for the connections that follow.
      expect((await prisma.$queryRaw<{ setting: string }[]>`SELECT current_setting('enable_hashjoin') AS setting`)[0].setting).toBe('on')
    })
  })

  // N10. The unit rows (the mode off leaves a cooperative alone; a stop after the claim wins) are in tick.test.ts.
  it('after stop the tick claims nothing and audit has autopilot.stopped', async () => {
    await autopilot.enable(HTX_STOP, { userId: 'u1', userName: 'Trưởng', unlockedKinds: [], dailyCap: 30, snapshot: { test: 'n10' } })
    const due = { runAt: new Date(Date.now() - 5_000) }
    const first = (await repo.create(record(HTX_STOP, due)))!.id
    const second = (await repo.create(record(HTX_STOP, due)))!.id

    // The tick use case on the real repositories. Nothing here can execute (the decision is a spy, and no kind has passed the probation).
    const { RunAutopilotTickUseCase } = require('@/application/agent/autopilot/RunAutopilotTickUseCase')
    const decideSpy = jest.fn(async () => ({ outcome: 'executed', result: {} }))
    const claimSpy = jest.spyOn(autopilot, 'claimDue')
    const tick = new RunAutopilotTickUseCase({
      autopilot,
      proposals: repo,
      decide: decideSpy,
      roles: { read: async () => ({ roles: ['manager'], enabled: true, htxCode: HTX_STOP }) },
      htxProfileId: async () => 'h',
      liveSettings: async () => null,
      notifier: { stopped: async () => undefined, decided: async () => undefined },
    })

    // The twin: while the mode is on, the tick claims the due windows (and gives them back: no probation, so nothing runs).
    expect((await autopilot.get(HTX_STOP)).enabled).toBe(true)
    expect(await tick.execute(HTX_STOP)).toEqual({ ran: 0, failed: 0, returned: 2, stopped: null })
    expect(await claimSpy.mock.results[0].value).toHaveLength(2)
    expect(decideSpy).not.toHaveBeenCalled()
    // The windows were given back; open them again for the stop below.
    await prisma.$executeRaw`UPDATE platform.agent_proposals SET run_at = now() - interval '5 seconds' WHERE id IN (${first}::uuid, ${second}::uuid)`
    const claimed = await autopilot.claimDue(HTX_STOP, 1)
    expect(claimed).toHaveLength(1)
    await autopilot.releaseClaims(HTX_STOP, claimed.map((c) => c.id))
    claimSpy.mockClear()

    const before = (await eventsOf(HTX_STOP, 'autopilot.stopped')).length
    expect(await autopilot.stop(HTX_STOP, 'manual', 'u1')).toEqual({ returned: 2 })

    // The tick claims nothing and runs nothing, and both windows are cleared.
    expect(await tick.execute(HTX_STOP)).toEqual({ ran: 0, failed: 0, returned: 0, stopped: null })
    expect(claimSpy).not.toHaveBeenCalled()
    expect(decideSpy).not.toHaveBeenCalled()
    // And a claim made directly finds nothing either.
    expect(await autopilot.claimDue(HTX_STOP, 20)).toEqual([])
    for (const id of [first, second]) expect(await rowOf(id)).toMatchObject({ status: 'proposed', run_at: null, run_claimed_at: null })
    expect((await autopilot.get(HTX_STOP)).enabled).toBe(false)

    const stopped = await eventsOf(HTX_STOP, 'autopilot.stopped')
    expect(stopped).toHaveLength(before + 1)
    expect(stopped[stopped.length - 1].new_data).toMatchObject({ reason: 'manual', returned: 2, actor: 'user:u1' })

    // A second stop changes nothing and writes no second event.
    expect(await autopilot.stop(HTX_STOP, 'manual', 'u1')).toBeNull()
    expect(await eventsOf(HTX_STOP, 'autopilot.stopped')).toHaveLength(before + 1)
  })
})
