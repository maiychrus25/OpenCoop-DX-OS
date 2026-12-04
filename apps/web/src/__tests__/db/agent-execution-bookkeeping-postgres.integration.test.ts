/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with platform/postgres/init/*.sql applied (and the Prisma migrations), and only when
// PROPOSAL_POLICY_TEST_DATABASE_URL is set (scripts/db-integration.sh sets it; this suite shares that variable). Cooperatives carry a
// per-run suffix, so the rows of other tests do not matter; the proposals it adds are deleted (audit and outbox are append-only).

export {}

const url = process.env.PROPOSAL_POLICY_TEST_DATABASE_URL
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('PROPOSAL_POLICY_TEST_DATABASE_URL must point at 127.0.0.1 or localhost')
}
const maybe = url ? describe : describe.skip

maybe('execution bookkeeping of a proposal on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let repo: import('@/infrastructure/db/agent/PrismaProposalRepository').PrismaProposalRepository
  let Decide: typeof import('@/application/agent/DecideProposalUseCase').DecideProposalUseCase
  const suffix = String(Date.now()).slice(-6)
  const HTX = `EA${suffix}`
  const OTHER = `EB${suffix}`
  const decision = { userId: 'u1', userName: 'Trưởng', role: 'manager', channel: 'web' as const, note: null, editedPayload: null }
  const meta = { agent: 'bulletin', kind: 'notification.internal', subjectIds: ['s'] }
  const RESULT = { ok: true, marker: 'result-marker-3e71' }
  let seq = 0

  const record = (extra: object = {}) => {
    seq += 1
    const { evidenceDigest } = require('@/domain/agent/evidence')
    return {
      htxCode: HTX, runId: null, agent: 'bulletin', kind: 'notification.internal',
      payload: { template: 'sensor_silent', slots: { parcel_code: 'P-01', sensor: 'soil_moisture', hours: 12 }, subjects: [`s${seq}`] },
      reasonVi: 'x', evidence: { rows: [], sha256: evidenceDigest([]) }, confidence: null, risk: 'low' as const, origin: 'agent' as const,
      requestedBy: null, dedupeKey: `bk${suffix}-${seq}`, subjects: [`s${seq}`], expiresAt: new Date(Date.now() + 3_600_000), ...extra,
    }
  }
  /** An approved proposal, as it stands right after the claim and before anything is recorded. */
  const approved = async () => {
    const id = (await repo.create(record()))!.id
    await repo.claim(HTX, id, decision)
    return id
  }
  const age = (id: string) => prisma.$executeRaw`UPDATE platform.agent_proposals SET decided_at = now() - interval '20 minutes' WHERE id = ${id}::uuid`
  const rowOf = async (id: string) =>
    (await prisma.$queryRaw<{ status: string; execution_status: string | null; error_category: string | null; result: Record<string, unknown> | null }[]>`
      SELECT status, execution_status, error_category, result FROM platform.agent_proposals WHERE id = ${id}::uuid`)[0]
  const eventsOf = (id: string, op: string) =>
    prisma.$queryRaw<{ new_data: Record<string, unknown> }[]>`SELECT new_data FROM audit.events WHERE row_id = ${id} AND op = ${op} ORDER BY id`
  const failInterrupted = (htx: string) => (repo as unknown as { failInterrupted(htx: string): Promise<void> }).failInterrupted(htx)

  beforeAll(() => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    repo = new (require('@/infrastructure/db/agent/PrismaProposalRepository').PrismaProposalRepository)()
    Decide = require('@/application/agent/DecideProposalUseCase').DecideProposalUseCase
  })
  afterAll(async () => {
    await prisma.$executeRawUnsafe(`DELETE FROM platform.agent_proposals WHERE htx_code IN ($1, $2)`, HTX, OTHER)
    await prisma.$disconnect()
  })

  it('markExecuted with another htx changes nothing and writes no audit', async () => {
    const id = await approved()
    expect(await repo.markExecuted(OTHER, id, RESULT, meta)).toBe(false)
    expect(await repo.markFailed(OTHER, id, 'x', meta, 'execution_domain_error')).toBe(false)
    expect(await repo.markBookkeepingPending(OTHER, id, RESULT)).toBe(false)
    expect(await rowOf(id)).toMatchObject({ status: 'approved', execution_status: null, error_category: null, result: null })
    expect(await eventsOf(id, 'agent.proposal.executed')).toHaveLength(0)
    expect(await eventsOf(id, 'agent.proposal.failed')).toHaveLength(0)
    // The owner can still record it.
    expect(await repo.markExecuted(HTX, id, RESULT, meta)).toBe(true)
    expect(await rowOf(id)).toMatchObject({ status: 'executed', execution_status: 'executed_ok', error_category: null })
  })

  it('a repeated markExecuted writes one audit event', async () => {
    const id = await approved()
    expect(await repo.markExecuted(HTX, id, RESULT, meta)).toBe(true)
    expect(await repo.markExecuted(HTX, id, RESULT, meta)).toBe(false)
    expect(await repo.markFailed(HTX, id, 'late', meta, 'execution_domain_error')).toBe(false)
    expect(await eventsOf(id, 'agent.proposal.executed')).toHaveLength(1)
    expect(await eventsOf(id, 'agent.proposal.failed')).toHaveLength(0)
    expect((await rowOf(id)).status).toBe('executed')
  })

  it('every ending writes its execution status and error category', async () => {
    const failedDomain = await approved()
    await repo.markFailed(HTX, failedDomain, 'Ao đã đóng', meta, 'execution_domain_error')
    expect(await rowOf(failedDomain)).toMatchObject({ status: 'failed', execution_status: 'exec_failed', error_category: 'execution_domain_error' })
    expect((await eventsOf(failedDomain, 'agent.proposal.failed'))[0].new_data).toMatchObject({ error_category: 'execution_domain_error' })

    const failedInfra = await approved()
    await repo.markFailed(HTX, failedInfra, 'x', meta, 'bookkeeping_or_infra_error')
    expect(await rowOf(failedInfra)).toMatchObject({ execution_status: 'exec_failed', error_category: 'bookkeeping_or_infra_error' })

    const rejected = (await repo.create(record()))!.id
    await repo.markRejected(HTX, rejected, { ...decision, note: 'không' })
    expect(await rowOf(rejected)).toMatchObject({ status: 'rejected', execution_status: 'rejected_by_human', error_category: null })

    const stale = (await repo.create(record()))!.id
    await repo.markStale(HTX, stale, { actorId: 'u1', reasonVi: 'đã đổi' })
    expect(await rowOf(stale)).toMatchObject({ status: 'stale', execution_status: 'stale', error_category: 'evidence_stale_or_invalid' })

    const expired = (await repo.create(record()))!.id
    await repo.markExpired(HTX, expired, { actorId: 'u1' })
    expect(await rowOf(expired)).toMatchObject({ status: 'expired', execution_status: 'expired', error_category: null })

    const interrupted = await approved()
    await age(interrupted)
    await failInterrupted(HTX)
    expect(await rowOf(interrupted)).toMatchObject({ status: 'failed', execution_status: 'exec_failed', error_category: 'bookkeeping_or_infra_error' })
  })

  it('failInterrupted skips bookkeeping_pending rows', async () => {
    const pending = await approved()
    expect(await repo.markBookkeepingPending(HTX, pending, RESULT)).toBe(true)
    const lost = await approved()
    await age(pending)
    await age(lost)
    await failInterrupted(HTX)
    // The action of the first ran, so it is not failed; the second never recorded anything, so it is.
    expect(await rowOf(pending)).toMatchObject({ status: 'approved', execution_status: 'bookkeeping_pending', result: RESULT })
    expect(await rowOf(lost)).toMatchObject({ status: 'failed', execution_status: 'exec_failed' })
    expect(await eventsOf(pending, 'agent.proposal.failed')).toHaveLength(0)
    expect(await eventsOf(pending, 'agent.proposal.executed')).toHaveLength(0)
  })

  it('settle turns them into executed with one audit event', async () => {
    const id = await approved()
    await repo.markBookkeepingPending(HTX, id, RESULT)
    await age(id)

    // Another cooperative's read settles nothing of ours.
    await repo.list(OTHER, { limit: 10 })
    expect((await rowOf(id)).execution_status).toBe('bookkeeping_pending')

    // Two reads at once, then a third: one transition, one audit event.
    await Promise.all([repo.list(HTX, { limit: 50 }), repo.list(HTX, { limit: 50 })])
    await repo.list(HTX, { limit: 50 })
    expect(await rowOf(id)).toMatchObject({ status: 'executed', execution_status: 'executed_ok', error_category: null, result: RESULT })
    const events = await eventsOf(id, 'agent.proposal.executed')
    expect(events).toHaveLength(1)
    // Ids and flags only: the result body is not copied into the audit event.
    expect(events[0].new_data).toMatchObject({ actor: 'system:web', agent: 'bulletin', kind: 'notification.internal', bookkeeping_recovered: true })
    expect(JSON.stringify(events[0].new_data)).not.toContain('result-marker-3e71')
    expect(await eventsOf(id, 'agent.proposal.failed')).toHaveLength(0)
  })

  it('settle hands a task waiting for the staff app over, not executed; an unreadable result is left alone', async () => {
    const { WAITING_FOR_STAFF_APP } = require('@/application/agent/actions/staff-task-create.action')
    const waiting = await approved()
    await repo.markBookkeepingPending(HTX, waiting, { state: WAITING_FOR_STAFF_APP })
    const unreadable = await approved()
    await repo.markBookkeepingPending(HTX, unreadable, RESULT)
    await prisma.$executeRaw`UPDATE platform.agent_proposals SET result = NULL WHERE id = ${unreadable}::uuid`
    await age(unreadable)

    await repo.list(HTX, { limit: 50 })

    expect(await rowOf(waiting)).toMatchObject({ status: 'sent_to_staff_app', execution_status: 'executed_ok' })
    expect(await eventsOf(waiting, 'agent.proposal.sent_to_staff_app')).toHaveLength(1)
    // Not failed (the action ran), not executed (nothing to record): it stays as it is for a person to look at.
    expect(await rowOf(unreadable)).toMatchObject({ status: 'approved', execution_status: 'bookkeeping_pending', result: null })
    expect(await eventsOf(unreadable, 'agent.proposal.executed')).toHaveLength(0)
    expect(await eventsOf(unreadable, 'agent.proposal.failed')).toHaveLength(0)
  })

  it('the overdue expiry inside create writes status expired and execution_status expired, and touches nothing else', async () => {
    const overdue = (await repo.create(record({ dedupeKey: `ov${suffix}`, subjects: ['ov'] })))!.id
    await prisma.$executeRaw`UPDATE platform.agent_proposals SET expires_at = now() - interval '1 hour' WHERE id = ${overdue}::uuid`
    const open = (await repo.create(record({ dedupeKey: `op${suffix}`, subjects: ['op'] })))!.id

    // Same kind and dedupe key as the overdue row: create expires it, and is then allowed to insert.
    expect(await repo.create(record({ dedupeKey: `ov${suffix}`, subjects: ['ov'] }))).not.toBeNull()
    expect(await rowOf(overdue)).toMatchObject({ status: 'expired', execution_status: 'expired', error_category: null })
    expect(await eventsOf(overdue, 'agent.proposal.expired')).toHaveLength(1)

    // A row that is not overdue (or whose key differs) is not touched and gets no event.
    expect(await rowOf(open)).toMatchObject({ status: 'proposed', execution_status: null })
    expect(await eventsOf(open, 'agent.proposal.expired')).toHaveLength(0)
  })

  it('expireOrphaned writes status expired and execution_status expired once; a second sweep changes nothing and writes no audit', async () => {
    const { PrismaAppActionRepository } = require('@/infrastructure/db/agent/PrismaAppActionRepository')
    const [orphan] = await prisma.$queryRaw<{ id: string }[]>`
      INSERT INTO platform.agent_proposals (htx_code, agent, kind, payload, reason_vi, evidence, risk, dedupe_key, expires_at)
      VALUES (${HTX}, 'test', ${`app.zz${suffix}.act`}, '{}'::jsonb, 'x', '[]'::jsonb, 'low', gen_random_uuid()::text, now() + interval '1 day')
      RETURNING id::text`
    await new PrismaAppActionRepository().expireOrphaned()
    expect(await rowOf(orphan.id)).toMatchObject({ status: 'expired', execution_status: 'expired', error_category: null })
    expect(await eventsOf(orphan.id, 'agent.proposal.expired')).toHaveLength(1)

    await new PrismaAppActionRepository().expireOrphaned()
    expect(await eventsOf(orphan.id, 'agent.proposal.expired')).toHaveLength(1)
    expect(await rowOf(orphan.id)).toMatchObject({ status: 'expired', execution_status: 'expired' })
  })

  it('markBookkeepingPending is audited under the application actor, not the session user', async () => {
    const id = await approved()
    expect(await repo.markBookkeepingPending(HTX, id, RESULT)).toBe(true)
    const [event] = await prisma.$queryRaw<{ actor: string }[]>`
      SELECT actor FROM audit.events WHERE table_name = 'agent_proposals' AND op = 'UPDATE' AND row_id = ${id} ORDER BY id DESC LIMIT 1`
    expect(event.actor).toBe('system:web')
  })

  it('the action runs once through the three tries and the later settle', async () => {
    const id = (await repo.create(record()))!.id
    const tenant = { userId: 'u1', role: 'manager' as const, htxCode: HTX, htxProfileId: 'h' }
    const execute = jest.fn(async () => RESULT)
    // The database refuses every recording of "executed": the three tries fail; the rest is the real repository.
    const markExecuted = jest.fn(async () => { throw new Error('connection reset') })
    const flaky = {
      findById: repo.findById.bind(repo), claim: repo.claim.bind(repo), markRejected: repo.markRejected.bind(repo), markStale: repo.markStale.bind(repo),
      markExpired: repo.markExpired.bind(repo), markFailed: repo.markFailed.bind(repo), markBookkeepingPending: repo.markBookkeepingPending.bind(repo), markExecuted,
    }
    const sleeps: number[] = []
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    const useCase = new Decide(flaky as never, undefined, execute, undefined, undefined, undefined, undefined, undefined, async (ms) => { sleeps.push(ms) })

    const outcome = await useCase.execute({ proposalId: id, tenant, userName: 'Trưởng', decision: 'approve', channel: 'web' })
    errorSpy.mockRestore()

    expect(outcome.outcome).toBe('executed')
    expect(markExecuted).toHaveBeenCalledTimes(3)
    expect(sleeps).toEqual([250, 1000])
    expect(execute).toHaveBeenCalledTimes(1)
    expect(await rowOf(id)).toMatchObject({ status: 'approved', execution_status: 'bookkeeping_pending', result: RESULT })

    // A later read settles it; a second decision finds it decided. Neither runs the action again.
    await repo.list(HTX, { limit: 50 })
    expect(await rowOf(id)).toMatchObject({ status: 'executed', execution_status: 'executed_ok' })
    expect((await useCase.execute({ proposalId: id, tenant, userName: 'Trưởng', decision: 'approve', channel: 'web' })).outcome).toBe('already_decided')
    expect(execute).toHaveBeenCalledTimes(1)
    expect(await eventsOf(id, 'agent.proposal.executed')).toHaveLength(1)
  })
})
