/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// WP19-03 N14: the scripted proxy of the UAT item U10 (the real UAT needs a staging tenant and people; see docs/rules-and-limits.md).
// Real repositories, the real decision use case and the real policy; only the action itself is replaced by a recording function.
// Runs against a throwaway Postgres with platform/postgres/init/*.sql applied (and the Prisma migrations), and only when
// PROPOSAL_POLICY_TEST_DATABASE_URL is set (scripts/db-integration.sh sets it; this suite shares that variable). Cooperatives carry a
// per-run suffix; the runs and proposals it adds are deleted (audit and outbox are append-only and nothing here writes to them directly).

export {}

const url = process.env.PROPOSAL_POLICY_TEST_DATABASE_URL
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('PROPOSAL_POLICY_TEST_DATABASE_URL must point at 127.0.0.1 or localhost')
}
const maybe = url ? describe : describe.skip

maybe('U10 scripted: money and food safety need a person, stale evidence stops, an executed proposal is traceable', () => {
  let prisma: import('@prisma/client').PrismaClient
  let runs: import('@/infrastructure/db/agent/PrismaAgentRunRepository').PrismaAgentRunRepository
  let repo: import('@/infrastructure/db/agent/PrismaProposalRepository').PrismaProposalRepository
  let Decide: typeof import('@/application/agent/DecideProposalUseCase').DecideProposalUseCase
  let Batch: typeof import('@/application/agent/BatchDecideProposalsUseCase').BatchDecideProposalsUseCase
  const suffix = String(Date.now()).slice(-6)
  const HTX = `UA${suffix}`
  const manager = (userId: string) => ({ userId, role: 'manager' as const, htxCode: HTX, htxProfileId: 'h' })
  const RESULT = { ok: true }
  const savedEnv: Record<string, string | undefined> = {}
  let seq = 0

  const base = (extra: object = {}) => {
    seq += 1
    const { evidenceDigest } = require('@/domain/agent/evidence')
    return {
      htxCode: HTX, runId: null, agent: 'bulletin', kind: 'notification.internal',
      payload: { template: 'sensor_silent', slots: { parcel_code: 'P-01', sensor: 'soil_moisture', hours: 12 }, subjects: [`s${seq}`] },
      reasonVi: 'x', evidence: { rows: [], sha256: evidenceDigest([]) }, confidence: null, risk: 'low' as const, origin: 'agent' as const,
      requestedBy: null, dedupeKey: `u10${suffix}-${seq}`, subjects: [`s${seq}`], expiresAt: new Date(Date.now() + 3_600_000), ...extra,
    }
  }
  /** A human money request (ledger.adjust): origin user, high risk, sent by manager `requester`. */
  const moneyRequest = (requester: string) =>
    base({
      agent: 'assistant', kind: 'ledger.adjust', origin: 'user', risk: 'high', requestedBy: requester, requestedByName: 'Người gửi', requestedByRole: 'manager',
      payload: { household_id: 'hh-fake-1', amount_vnd: '5000', reason: 'điều chỉnh thử nghiệm' }, subjects: ['hh-fake-1'],
    })
  const rowOf = async (id: string) =>
    (await prisma.$queryRaw<{ status: string; execution_status: string | null; run_id: string | null; correlation_id: string | null }[]>`
      SELECT status, execution_status, run_id::text AS run_id, correlation_id::text AS correlation_id FROM platform.agent_proposals WHERE id = ${id}::uuid`)[0]
  const eventsOf = (id: string, op: string) =>
    prisma.$queryRaw<{ new_data: Record<string, unknown> }[]>`SELECT new_data FROM audit.events WHERE row_id = ${id} AND op = ${op} ORDER BY id`
  const useCase = (execute: jest.Mock, loaders?: object) => new Decide(repo as never, loaders as never, execute)
  const decide = (uc: InstanceType<typeof Decide>, proposalId: string, userId: string, channel: 'web' | 'autopilot' = 'web') =>
    uc.execute({ proposalId, tenant: manager(userId), userName: 'Trưởng', decision: 'approve', channel })

  beforeAll(() => {
    // The money switches are off by default; a leftover value in this process must not change the answers below.
    for (const name of ['DXOS_TWO_PERSON_MONEY', 'DXOS_EMERGENCY_SELF_APPROVAL', 'DXOS_DEMO_SELF_APPROVAL', 'DXOS_DEMO_REALM', 'DXOS_MONEY_STEP_UP']) {
      savedEnv[name] = process.env[name]
      delete process.env[name]
    }
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    runs = new (require('@/infrastructure/db/agent/PrismaAgentRunRepository').PrismaAgentRunRepository)()
    repo = new (require('@/infrastructure/db/agent/PrismaProposalRepository').PrismaProposalRepository)()
    Decide = require('@/application/agent/DecideProposalUseCase').DecideProposalUseCase
    Batch = require('@/application/agent/BatchDecideProposalsUseCase').BatchDecideProposalsUseCase
  })
  afterAll(async () => {
    for (const [name, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    await prisma.$executeRawUnsafe(`DELETE FROM platform.agent_proposals WHERE htx_code = $1`, HTX)
    await prisma.$executeRawUnsafe(`DELETE FROM platform.agent_runs WHERE htx_code = $1`, HTX)
    await prisma.$disconnect()
  })

  it('a money proposal needs a person: autopilot is blocked, its own requester is blocked, another manager is accepted', async () => {
    const execute = jest.fn(async () => RESULT)
    const uc = useCase(execute)
    const id = (await repo.create(moneyRequest('u-req')))!.id

    expect(await decide(uc, id, 'u-auto', 'autopilot')).toMatchObject({ outcome: 'policy_blocked' })
    expect(await decide(uc, id, 'u-req')).toEqual({ outcome: 'self_approval' })
    expect(execute).not.toHaveBeenCalled()
    expect(await rowOf(id)).toMatchObject({ status: 'proposed', execution_status: null })
    expect(await eventsOf(id, 'agent.proposal.approved')).toHaveLength(0)

    // The twin: another manager approves the same request.
    expect((await decide(uc, id, 'u-other')).outcome).toBe('executed')
    expect(execute).toHaveBeenCalledTimes(1)
    expect(await rowOf(id)).toMatchObject({ status: 'executed', execution_status: 'executed_ok' })
  })

  it('a food-safety kind is not batchable; an ordinary kind is', async () => {
    const execute = jest.fn(async () => RESULT)
    const uc = useCase(execute)
    const batch = new Batch((input) => uc.execute(input), repo as never)
    const food = (await repo.create(base({ agent: 'journal-review', kind: 'journal.approve', payload: { entry_ids: ['entry-u10'] }, subjects: ['entry-u10'] })))!.id
    const ordinary = (await repo.create(base()))!.id

    expect(await batch.execute({ ids: [food], decision: 'approve', tenant: manager('u1'), userName: 'Trưởng' })).toEqual([
      { id: food, outcome: 'not_eligible', message_vi: expect.any(String) },
    ])
    expect(execute).not.toHaveBeenCalled()
    expect(await rowOf(food)).toMatchObject({ status: 'proposed' })

    // The batch answer carries no reason, so the reason is pinned where it is exposed: the batch rule itself. The stored proposal has no
    // verdicts and is not high risk, so the food-safety flag is the only thing that can refuse it; the twin is the same definition with
    // only that flag off (what removing `foodSafety: true` from journal.approve would do).
    const { getAction } = require('@/application/agent/action-catalog')
    const { isBatchEligible } = require('@/application/agent/policy')
    const stored = await repo.findById(HTX, food)
    const definition = getAction('journal.approve', HTX)
    expect(definition.foodSafety).toBe(true)
    expect(stored!.policy?.verdicts ?? []).toEqual([])
    expect(stored!.risk).not.toBe('high')
    expect(isBatchEligible(definition, stored)).toBe(false)
    expect(isBatchEligible({ ...definition, foodSafety: false }, stored)).toBe(true)

    expect((await batch.execute({ ids: [ordinary], decision: 'approve', tenant: manager('u1'), userName: 'Trưởng' }))[0]).toMatchObject({ id: ordinary, outcome: 'executed' })
    expect(execute).toHaveBeenCalledTimes(1)
  })

  it('evidence that changed after the proposal makes it stale and nothing runs', async () => {
    const { canonicalJson, sha256Hex, evidenceDigest } = require('@/domain/agent/evidence')
    const seen = { status: 'OPEN' }
    const rows = [{ table: 'journal_entries', id: 'entry-u10', sha256: sha256Hex(canonicalJson(seen)) }]
    const evidence = { rows, sha256: evidenceDigest(rows) }
    const id = (await repo.create(base({ evidence })))!.id
    const execute = jest.fn(async () => RESULT)

    // The record changed since the agent looked at it.
    expect(await decide(useCase(execute, { journal_entries: async () => ({ status: 'APPROVED' }) }), id, 'u1')).toMatchObject({ outcome: 'stale' })
    expect(execute).not.toHaveBeenCalled()
    expect(await rowOf(id)).toMatchObject({ status: 'stale', execution_status: 'stale' })

    // The twin: unchanged evidence lets the same kind of proposal through.
    const fresh = (await repo.create(base({ evidence })))!.id
    expect((await decide(useCase(execute, { journal_entries: async () => seen }), fresh, 'u1')).outcome).toBe('executed')
    expect(execute).toHaveBeenCalledTimes(1)
  })

  // The budget half of U10 (a settings read that fails makes every paid provider wait) is asserted in
  // platform/agent/tests/test_external_providers.py (fetch_settings fails closed) and agent-settings.test.ts (the read rejects).

  it('an executed proposal has its run, one correlation id and an intact audit chain', async () => {
    const run = await runs.start({ htxCode: HTX, agent: 'bulletin', trigger: 'manual', provider: 'replay', profileVersion: 'bulletin@1' })
    const id = (await repo.create(base({ runId: run.id, profileVersion: 'bulletin@1' })))!.id
    const execute = jest.fn(async () => RESULT)

    expect((await decide(useCase(execute), id, 'u1')).outcome).toBe('executed')

    expect(await rowOf(id)).toMatchObject({ status: 'executed', execution_status: 'executed_ok', run_id: run.id, correlation_id: run.correlationId })
    const events = await prisma.$queryRaw<{ id: bigint; op: string; new_data: Record<string, unknown> }[]>`
      SELECT id, op, new_data FROM audit.events WHERE row_id = ${id} AND op LIKE 'agent.proposal.%' ORDER BY id`
    expect(events.map((e) => e.op)).toEqual(['agent.proposal.created', 'agent.proposal.approved', 'agent.proposal.executed'])
    for (const event of events) expect(event.new_data.correlation_id).toBe(run.correlationId)

    // Each of these events hashes to its stored hash and links to the event before it.
    const [{ bad, unlinked }] = await prisma.$queryRaw<{ bad: bigint; unlinked: bigint }[]>`
      SELECT count(*) FILTER (WHERE e.hash IS DISTINCT FROM audit.event_hash(e.prev_hash, e.id, e.occurred_at, e.source, e.table_name, e.op, e.row_id, e.actor, e.old_data, e.new_data)) AS bad,
             count(*) FILTER (WHERE e.prev_hash IS DISTINCT FROM (SELECT p.hash FROM audit.events p WHERE p.id < e.id ORDER BY p.id DESC LIMIT 1)) AS unlinked
        FROM audit.events e WHERE e.row_id = ${id}`
    expect(Number(bad)).toBe(0)
    expect(Number(unlinked)).toBe(0)

    // What is proven: this suite's own events hash to their stored hash and link to the event before them (above). The whole-chain call
    // below adds only "no break at or after these events", and only when no earlier break exists: verify_chain() reports the first bad
    // id and stops, and another suite of the same database deliberately alters older events. It does not prove the older events.
    const [{ first_bad_id }] = await prisma.$queryRaw<{ checked: bigint; first_bad_id: bigint | null }[]>`SELECT * FROM audit.verify_chain()`
    expect(first_bad_id === null || Number(first_bad_id) < Number(events[0].id)).toBe(true)
  })
})
