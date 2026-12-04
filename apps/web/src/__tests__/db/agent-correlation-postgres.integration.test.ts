/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with platform/postgres/init/*.sql applied (and the Prisma migrations), and only when
// PROPOSAL_POLICY_TEST_DATABASE_URL is set (scripts/db-integration.sh sets it; this suite shares that variable). Cooperatives carry a
// per-run suffix, so the rows of other tests do not matter; the proposals and runs it adds are deleted (audit and outbox are append-only).

export {}

const url = process.env.PROPOSAL_POLICY_TEST_DATABASE_URL
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('PROPOSAL_POLICY_TEST_DATABASE_URL must point at 127.0.0.1 or localhost')
}
const maybe = url ? describe : describe.skip

const PAYLOAD_MARKER = 'payload-marker-7f3a'
const REASON_MARKER = 'reason-marker-9c1d'

/** True when any string anywhere in the value contains the marker. */
function leaks(value: unknown, marker: string): boolean {
  return JSON.stringify(value).includes(marker)
}

maybe('the correlation id of an agent run, its proposal, its audit events and its outbox events on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let runs: import('@/infrastructure/db/agent/PrismaAgentRunRepository').PrismaAgentRunRepository
  let repo: import('@/infrastructure/db/agent/PrismaProposalRepository').PrismaProposalRepository
  const suffix = String(Date.now()).slice(-6)
  const HTX = `CA${suffix}`
  const OTHER = `CB${suffix}`
  const evidence = { rows: [], sha256: 'e' }
  const decision = { userId: 'u1', userName: 'Trưởng', role: 'manager', channel: 'web' as const, note: null, editedPayload: null }
  const stored = { verdicts: [], evaluated_at: '2026-12-01T00:00:00.000Z', digest: 'd'.repeat(64), policy_version: 'policy@1' }

  const record = (n: number, extra: object = {}) => ({
    htxCode: HTX, runId: null, agent: 'bulletin', kind: 'notification.internal', payload: { n, marker: PAYLOAD_MARKER }, reasonVi: REASON_MARKER,
    evidence, confidence: null, risk: 'low' as const, origin: 'agent' as const, requestedBy: null, dedupeKey: `k${n}`, subjects: [`s${n}`],
    expiresAt: new Date(Date.now() + 3_600_000), policy: stored, profileVersion: 'bulletin@1', ...extra,
  })
  const auditOf = async (id: string) =>
    prisma.$queryRaw<{ op: string; new_data: Record<string, unknown> }[]>`
      SELECT op, new_data FROM audit.events WHERE row_id = ${id} AND op LIKE 'agent.proposal.%' ORDER BY id`
  const outboxOf = async (id: string) =>
    prisma.$queryRaw<{ topic: string; payload: Record<string, unknown> }[]>`
      SELECT topic, payload FROM core.outbox WHERE subject = ${id} AND topic LIKE 'core.proposal.%' ORDER BY id`

  beforeAll(() => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    const { PrismaAgentRunRepository } = require('@/infrastructure/db/agent/PrismaAgentRunRepository')
    const { PrismaProposalRepository } = require('@/infrastructure/db/agent/PrismaProposalRepository')
    runs = new PrismaAgentRunRepository()
    repo = new PrismaProposalRepository()
  })
  afterAll(async () => {
    await prisma.$executeRawUnsafe(`DELETE FROM platform.agent_proposals WHERE htx_code IN ($1, $2)`, HTX, OTHER)
    await prisma.$executeRawUnsafe(`DELETE FROM platform.agent_runs WHERE htx_code IN ($1, $2)`, HTX, OTHER)
    await prisma.$disconnect()
  })

  it('one correlation id on run, proposal, created/approved/executed audit and both outbox events', async () => {
    const run = await runs.start({ htxCode: HTX, agent: 'bulletin', trigger: 'manual', provider: 'replay', profileVersion: 'bulletin@1', sourceEventId: 'evt-1' })
    expect(run.correlationId).toMatch(/^[0-9a-f-]{36}$/)
    const created = await repo.create(record(1, { runId: run.id }))
    const id = created!.id

    expect((await repo.findById(HTX, id))).toMatchObject({ correlationId: run.correlationId, profileVersion: 'bulletin@1', runId: run.id })
    const claimed = await repo.claim(HTX, id, decision)
    expect(claimed?.correlationId).toBe(run.correlationId)
    await repo.markExecuted(HTX, id, { ok: true }, { agent: 'bulletin', kind: 'notification.internal', subjectIds: ['s1'] })

    const audit = await auditOf(id)
    expect(audit.map((e) => e.op)).toEqual(['agent.proposal.created', 'agent.proposal.approved', 'agent.proposal.executed'])
    for (const event of audit) expect(event.new_data.correlation_id).toBe(run.correlationId)
    expect(audit[0].new_data).toMatchObject({ run_id: run.id, profile_version: 'bulletin@1', owner: 'ai_lead', policy_version: 'policy@1' })

    const outbox = await outboxOf(id)
    expect(outbox.map((e) => e.topic)).toEqual(['core.proposal.created', 'core.proposal.decided'])
    for (const event of outbox) expect(event.payload.correlation_id).toBe(run.correlationId)

    const [row] = await prisma.$queryRaw<{ profile_version: string; source_event_id: string }[]>`SELECT profile_version, source_event_id FROM platform.agent_runs WHERE id = ${run.id}::uuid`
    expect(row).toEqual({ profile_version: 'bulletin@1', source_event_id: 'evt-1' })
  })

  it('a proposal without a run gets its own id', async () => {
    const created = await repo.create(record(2))
    const found = await repo.findById(HTX, created!.id)
    expect(found?.runId).toBeNull()
    expect(found?.correlationId).toMatch(/^[0-9a-f-]{36}$/)
    const [created2] = await auditOf(created!.id)
    expect(created2.new_data.correlation_id).toBe(found?.correlationId)
    expect(created2.new_data.run_id).toBeNull()
  })

  it('a proposal never takes the correlation id of a run of another cooperative', async () => {
    const foreign = await runs.start({ htxCode: OTHER, agent: 'bulletin', trigger: 'manual', provider: 'replay' })
    const created = await repo.create(record(3, { runId: foreign.id }))
    expect((await repo.findById(HTX, created!.id))?.correlationId).not.toBe(foreign.correlationId)
  })

  it('a run joins a trace only when its own cooperative already carries the id: unknown and foreign ids fail alike', async () => {
    const first = await runs.start({ htxCode: HTX, agent: 'bulletin', trigger: 'event', provider: 'replay' })
    const joined = await runs.start({ htxCode: HTX, agent: 'bulletin', trigger: 'event', provider: 'replay', correlationId: first.correlationId })
    expect(joined.correlationId).toBe(first.correlationId)

    // A trace the cooperative knows only through a proposal can be joined too.
    const lone = await repo.create(record(7))
    const loneId = (await repo.findById(HTX, lone!.id))!.correlationId!
    expect((await runs.start({ htxCode: HTX, agent: 'bulletin', trigger: 'event', provider: 'replay', correlationId: loneId })).correlationId).toBe(loneId)

    const attempt = async (htxCode: string, correlationId: string) => {
      try {
        await runs.start({ htxCode, agent: 'bulletin', trigger: 'event', provider: 'replay', correlationId })
      } catch (err) {
        return err as Error
      }
      throw new Error('expected INVALID_CORRELATION_ID')
    }
    const unknown = await attempt(HTX, '00000000-0000-4000-8000-0000000000aa')
    const foreign = await attempt(OTHER, first.correlationId)
    const foreignProposal = await attempt(OTHER, loneId)
    expect(unknown.message).toBe('INVALID_CORRELATION_ID')
    expect(foreign.message).toBe(unknown.message)
    expect(foreignProposal.message).toBe(unknown.message)
    expect(foreign.constructor).toBe(unknown.constructor)
    // The refused attempts left no run behind.
    const [{ n }] = await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM platform.agent_runs WHERE htx_code = ${OTHER} AND correlation_id IN (${first.correlationId}::uuid, ${loneId}::uuid)`
    expect(Number(n)).toBe(0)
  })

  it('audit details added by this slice hold ids only; payload text appears only under the four legacy keys', async () => {
    const LEGACY_KEYS = ['result', 'note', 'error', 'edited']
    const RESULT_MARKER = 'result-marker-2b8e'
    const NOTE_MARKER = 'note-marker-5d40'
    const ERROR_MARKER = 'error-marker-a617'
    const EDIT_MARKER = 'edit-marker-c93f'
    const markers = [PAYLOAD_MARKER, REASON_MARKER, RESULT_MARKER, NOTE_MARKER, ERROR_MARKER, EDIT_MARKER]

    // The scan can fail: it finds a marker in anything that holds one, and the proposal row does hold both.
    expect(leaks({ payload: { marker: PAYLOAD_MARKER } }, PAYLOAD_MARKER)).toBe(true)
    const probe = await repo.create(record(4))
    const [row] = await prisma.$queryRaw<{ payload: unknown; reason_vi: string }[]>`SELECT payload, reason_vi FROM platform.agent_proposals WHERE id = ${probe!.id}::uuid`
    expect(leaks(row.payload, PAYLOAD_MARKER)).toBe(true)
    expect(row.reason_vi).toBe(REASON_MARKER)

    // Executed (and approved, with a money-style edit), rejected, failed.
    await repo.claim(HTX, probe!.id, { ...decision, editedPayload: { n: 4, marker: EDIT_MARKER }, policy: { rules: [], digest: 'd', verdicts: [], version: 'policy@1', created_version: 'policy@1' } })
    await repo.markExecuted(HTX, probe!.id, { note_text: RESULT_MARKER }, { agent: 'bulletin', kind: 'notification.internal', subjectIds: ['s4'] })
    const rejected = await repo.create(record(5))
    await repo.markRejected(HTX, rejected!.id, { ...decision, note: NOTE_MARKER })
    const failed = await repo.create(record(6))
    await repo.claim(HTX, failed!.id, decision)
    await repo.markFailed(HTX, failed!.id, ERROR_MARKER, { agent: 'bulletin', kind: 'notification.internal', subjectIds: ['s6'] }, 'execution_domain_error')

    const events: { op: string; details: Record<string, unknown> }[] = []
    for (const id of [probe!.id, rejected!.id, failed!.id]) {
      for (const e of await auditOf(id)) events.push({ op: e.op, details: e.new_data })
      for (const e of await outboxOf(id)) events.push({ op: e.topic, details: e.payload })
    }
    expect(events.map((e) => e.op).sort()).toEqual([
      'agent.proposal.approved', 'agent.proposal.approved', 'agent.proposal.created', 'agent.proposal.created', 'agent.proposal.created',
      'agent.proposal.executed', 'agent.proposal.failed', 'agent.proposal.rejected',
      'core.proposal.created', 'core.proposal.created', 'core.proposal.created',
      'core.proposal.decided', 'core.proposal.decided', 'core.proposal.decided',
    ].sort())

    // Every key (at any depth, named by its first-level key) that holds a marker, per marker.
    const holders = (marker: string) => events.flatMap((e) => Object.entries(e.details).filter(([, v]) => leaks(v, marker)).map(([key]) => `${e.op}:${key}`))
    // The legacy keys are the known gap: they still carry text (a result, a note, an error, an edit before/after).
    expect(holders(RESULT_MARKER)).toEqual(['agent.proposal.executed:result'])
    expect(holders(NOTE_MARKER)).toEqual(['agent.proposal.rejected:note'])
    expect(holders(ERROR_MARKER)).toEqual(['agent.proposal.failed:error'])
    expect(holders(EDIT_MARKER)).toEqual(['agent.proposal.approved:edited'])
    // The payload and reason text reach no key at all, except the edit's "before" copy of the payload.
    expect(holders(REASON_MARKER)).toEqual([])
    expect(holders(PAYLOAD_MARKER)).toEqual(['agent.proposal.approved:edited'])
    for (const marker of markers) {
      for (const holder of holders(marker)) expect(LEGACY_KEYS).toContain(holder.split(':')[1])
    }
  })
})
