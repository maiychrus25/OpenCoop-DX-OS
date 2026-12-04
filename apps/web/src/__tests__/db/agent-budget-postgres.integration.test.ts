/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with platform/postgres/init/*.sql applied, and only when PROPOSAL_POLICY_TEST_DATABASE_URL is
// set (scripts/db-integration.sh sets it; this suite shares that variable). Cooperatives carry a per-run suffix and every run it adds is deleted.
// WP21-02 (S5): a run counts once, a repeated finish changes nothing, an unpriced cost stays NULL.

export {}

const url = process.env.PROPOSAL_POLICY_TEST_DATABASE_URL
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('PROPOSAL_POLICY_TEST_DATABASE_URL must point at 127.0.0.1 or localhost')
}
const maybe = url ? describe : describe.skip

let callerHtx = ''
jest.mock('@/lib/api/internal-agent-auth', () => ({
  requireAgentCaller: jest.fn(async () => ({ sub: 'sa', azp: 'dxos-agent', htxCode: callerHtx, roles: ['agent'] })),
}))
jest.mock('@/application/agent/agent-budget', () => ({ alertBudgetThresholds: jest.fn(async () => undefined) }))

maybe('agent budget: reservation, repeated finish and unknown cost on real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let repo: import('@/infrastructure/db/agent/PrismaAgentRunRepository').PrismaAgentRunRepository
  let patchRun: (req: Request, ctx: unknown) => Promise<Response>
  const suffix = String(Date.now()).slice(-6)
  const HTX = `RB${suffix}`
  const OTHER = `RC${suffix}`
  const start = new Date(Date.now() - 24 * 3600 * 1000)
  const end = new Date(Date.now() + 24 * 3600 * 1000)

  beforeAll(async () => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    const { PrismaAgentRunRepository } = require('@/infrastructure/db/agent/PrismaAgentRunRepository')
    repo = new PrismaAgentRunRepository()
    patchRun = require('@/app/api/internal/agent/runs/[id]/route').PATCH
  })
  afterAll(async () => {
    await prisma.$executeRawUnsafe(`DELETE FROM platform.agent_runs WHERE htx_code IN ($1, $2)`, HTX, OTHER)
    await prisma.$disconnect()
  })
  beforeEach(async () => {
    await prisma.$executeRawUnsafe(`DELETE FROM platform.agent_runs WHERE htx_code IN ($1, $2)`, HTX, OTHER)
    callerHtx = HTX
  })

  const startRun = async (provider: string, htx = HTX) => (await repo.start({ htxCode: htx, agent: 'bulletin', trigger: 'manual', provider } as never)).id
  const row = async (id: string) =>
    (await prisma.$queryRawUnsafe<Record<string, unknown>[]>(
      `SELECT status, cost_estimate::float8 AS cost, cost_status, error_category, reserved_usd::float8 AS reserved, error FROM platform.agent_runs WHERE id = $1::uuid`, id))[0]
  const patch = (id: string, body: unknown) =>
    patchRun(new Request(`http://web/api/internal/agent/runs/${id}`, { method: 'PATCH', body: JSON.stringify(body) }), { params: { id } })

  // Red when: spentBetween counts a running run's cost, a finished run's reservation, or both.
  it('spent plus reserved never counts a run twice', async () => {
    const running = await startRun('anthropic') // reserves 0.05
    const finished = await startRun('openai') // reserves 0.05, then finishes with cost 0.2
    const internal = await startRun('ollama') // reserves nothing
    expect((await patch(finished, { status: 'ok', provider: 'openai', model: 'gpt-5-mini', external_calls: 1, cost_estimate_usd: 0.2 })).status).toBe(200)
    expect((await patch(internal, { status: 'ok', provider: 'ollama', cost_estimate_usd: 0 })).status).toBe(200)
    // The running run carries a cost by hand: a running run's cost must not count.
    await prisma.$executeRawUnsafe(`UPDATE platform.agent_runs SET cost_estimate = 9 WHERE id = $1::uuid`, running)
    expect((await row(finished)).reserved).toBe(0.05) // the reservation is still stored on the finished run, and does not count
    expect((await row(internal)).reserved).toBeNull()
    expect(await repo.spentBetween(HTX, start, end)).toEqual({ spent: 0.2, reserved: 0.05 })
  })

  // Red when: a finished run with an unknown cost stops holding its reservation (its money vanishes), or leaks into spent as an invented figure.
  it('a finished run with unknown cost keeps its reservation in the month held amount and adds nothing to spent', async () => {
    const paid = await startRun('openai') // stored reservation 0.05
    await patch(paid, { status: 'ok', provider: 'openai', model: 'mystery-model', external_calls: 1, cost_estimate_usd: null })
    const internalStart = await startRun('ollama') // no stored reservation; ends with a paid call of unknown cost
    await patch(internalStart, { status: 'ok', provider: 'openai', model: 'mystery-model', external_calls: 1, cost_estimate_usd: null })
    const measured = await startRun('openai')
    await patch(measured, { status: 'ok', provider: 'openai', model: 'gpt-5-mini', external_calls: 1, cost_estimate_usd: 0.2 })
    const internal = await startRun('ollama')
    await patch(internal, { status: 'ok', provider: 'ollama', cost_estimate_usd: 0 })
    expect((await row(internalStart)).reserved).toBeNull()
    // 0.05 (stored) + 0.05 (COALESCE of the missing one); the measured run and the internal run add nothing held.
    expect(await repo.spentBetween(HTX, start, end)).toEqual({ spent: 0.2, reserved: 0.1 })
    // Still held when the run is old: no 60-minute expiry for a finished unknown-cost run.
    await prisma.$executeRawUnsafe(`UPDATE platform.agent_runs SET started_at = now() - interval '3 hours' WHERE id = $1::uuid`, paid)
    expect((await repo.spentBetween(HTX, start, end)).reserved).toBe(0.1)
  })

  // Red when: the finished-unknown arm of `reserved` loses `cost_estimate IS NULL`, so a run with a stored cost counts in spent and reserved both.
  it('a finished unknown-status run that holds a stored cost counts in spent and not in reserved', async () => {
    const id = await startRun('openai')
    await patch(id, { status: 'ok', provider: 'openai', model: 'mystery-model', external_calls: 1, cost_estimate_usd: null })
    await prisma.$executeRawUnsafe(`UPDATE platform.agent_runs SET cost_estimate = 0.3 WHERE id = $1::uuid`, id)
    expect((await row(id)).cost_status).toBe('unknown')
    expect(await repo.spentBetween(HTX, start, end)).toEqual({ spent: 0.3, reserved: 0 })
  })

  // Red when: error_category is stored with an ok finish, or an ok finish that carries one is refused.
  it('error_category is stored only with a status that is not ok', async () => {
    const ok = await startRun('ollama')
    expect((await patch(ok, { status: 'ok', provider: 'ollama', error_category: 'execution_domain_error' })).status).toBe(200)
    const failed = await startRun('ollama')
    expect((await patch(failed, { status: 'failed', provider: 'ollama', error_category: 'provider_unavailable_or_timeout' })).status).toBe(200)
    expect((await row(ok)).error_category).toBeNull()
    expect((await row(failed)).error_category).toBe('provider_unavailable_or_timeout')
  })

  // Red when: a run that finishes between two reads counts its reservation and its cost together, or neither.
  it('a run that finishes between two reads moves from reserved to spent', async () => {
    const id = await startRun('anthropic')
    expect(await repo.spentBetween(HTX, start, end)).toEqual({ spent: 0, reserved: 0.05 })
    await patch(id, { status: 'ok', provider: 'anthropic', model: 'claude-haiku-5-5', external_calls: 1, cost_estimate_usd: 0.01 })
    expect(await repo.spentBetween(HTX, start, end)).toEqual({ spent: 0.01, reserved: 0 })
  })

  // Red when: the reservation TTL is dropped or the 60 minutes changed.
  it('a stale reservation expires', async () => {
    const id = await startRun('anthropic')
    await prisma.$executeRawUnsafe(`UPDATE platform.agent_runs SET started_at = now() - interval '61 minutes' WHERE id = $1::uuid`, id)
    expect(await repo.spentBetween(HTX, start, end)).toEqual({ spent: 0, reserved: 0 })
    await prisma.$executeRawUnsafe(`UPDATE platform.agent_runs SET started_at = now() - interval '59 minutes' WHERE id = $1::uuid`, id)
    expect(await repo.spentBetween(HTX, start, end)).toEqual({ spent: 0, reserved: 0.05 })
  })

  // Red when: finish loses its status = 'running' guard, so a second message rewrites cost, status or category.
  it('repeat finish is idempotent', async () => {
    const id = await startRun('openai')
    const first = await patch(id, { status: 'ok', provider: 'openai', model: 'gpt-5-mini', external_calls: 2, cost_estimate_usd: 0.3 })
    expect(first.status).toBe(200)
    const events = async () => Number((await prisma.$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT count(*) AS n FROM audit.events WHERE op = 'agent.external_call' AND row_id = $1`, id))[0].n)
    const before = { row: await row(id), events: await events() }
    const again = await patch(id, { status: 'failed', cost_estimate_usd: 99, external_calls: 5, error: 'x', error_category: 'bookkeeping_or_infra_error' })
    expect(again.status).toBe(200)
    expect(await again.json()).toEqual({ data: { id, status: 'ok', idempotent: true } })
    expect(await row(id)).toEqual(before.row)
    expect(before.row).toMatchObject({ status: 'ok', cost: 0.3, cost_status: 'measured', error_category: null })
    expect(await events()).toBe(before.events)
    expect(before.events).toBe(1)
  })

  // Red when: finish lets a token reach a run of another cooperative, or reads the cooperative from the body.
  it('a finish for another cooperative run is not_found and changes nothing', async () => {
    const id = await startRun('openai', OTHER)
    callerHtx = HTX
    const res = await patch(id, { htx_code: OTHER, status: 'failed', cost_estimate_usd: 5 })
    expect(res.status).toBe(404)
    expect(await row(id)).toMatchObject({ status: 'running', cost: null, cost_status: null })
  })

  // Red when: finish stops being an atomic claim of the running row, so two finishes at the same instant both win.
  it('two finishes at the same instant give exactly one finished', async () => {
    const id = await startRun('openai')
    const results = await Promise.all([
      repo.finish(HTX, id, { status: 'ok', provider: 'openai', externalCalls: 1, costEstimate: 0.1 }),
      repo.finish(HTX, id, { status: 'failed', provider: 'openai', externalCalls: 1, costEstimate: 0.2 }),
    ])
    expect([...results].sort()).toEqual(['already_finished', 'finished'])
    const stored = await row(id)
    expect([stored.status, stored.cost]).toEqual(results[0] === 'finished' ? ['ok', 0.1] : ['failed', 0.2])
  })

  // Red when: any step (route parsing, repository, column) turns a missing price into 0.
  it('a null cost through the real route reads back as NULL with cost_status unknown', async () => {
    const id = await startRun('openai')
    const res = await patch(id, { status: 'ok', provider: 'openai', model: 'mystery-model', external_calls: 2, cost_estimate_usd: null })
    expect(res.status).toBe(200)
    expect(await row(id)).toMatchObject({ status: 'ok', cost: null, cost_status: 'unknown' })
    // An internal run with cost 0 is a measured zero, kept apart: cost_status internal.
    const local = await startRun('ollama')
    await patch(local, { status: 'ok', provider: 'ollama', cost_estimate_usd: 0 })
    expect(await row(local)).toMatchObject({ cost: 0, cost_status: 'internal' })
  })

  // Red when: the SQL CHECK of either table and the TypeScript list of error codes drift apart (agent_proposals carries the same seven by S2).
  it('the SQL CHECK of error_category equals the TypeScript list on agent_runs and agent_proposals', async () => {
    const { AGENT_ERROR_CATEGORIES } = require('@/domain/agent/ports/AgentRunRepository')
    for (const table of ['agent_runs', 'agent_proposals']) {
      const rows = await prisma.$queryRawUnsafe<{ def: string }[]>(
        `SELECT pg_get_constraintdef(c.oid) AS def FROM pg_constraint c WHERE c.conrelid = $1::regclass AND pg_get_constraintdef(c.oid) LIKE '%error_category%'`, `platform.${table}`)
      expect(rows).toHaveLength(1)
      const codes = Array.from(rows[0].def.matchAll(/'([a-z_]+)'/g)).map((m) => m[1]).sort()
      expect(codes).toEqual([...AGENT_ERROR_CATEGORIES].sort())
    }
  })

  // Red when: an unknown-cost run adds to a sum or is not counted in its window, a window moves, or baselineDays stops being the distinct VIETNAM days.
  // The four measured baseline runs are laid so that counting runs gives 4, UTC days gives 2 (15th and 16th) and Vietnam days gives 3 (15th, 16th, 17th):
  // 11-15T10:00Z is Vietnam 15th, 11-15T18:00Z is Vietnam 16th (same UTC day, two Vietnam days), 11-16T05:00Z is Vietnam 16th (same Vietnam day as the
  // run before, another UTC day), 11-16T23:00Z is Vietnam 17th. Only the value 3 passes. finished_at is set with an UPDATE on the rows this test
  // created, to fixed instants and with a fixed `now`: the real route only stamps now(), and the test only chooses when those rows finished.
  it('recentSpend sums stored costs, counts unknown-cost runs apart, and counts distinct Vietnam baseline days', async () => {
    const NOW_FIXED = new Date('2026-11-20T12:00:00.000Z')
    const at = async (finishedAt: string, cost: number | null) => {
      const id = await startRun('openai')
      await patch(id, { status: 'ok', provider: 'openai', model: cost === null ? 'mystery-model' : 'gpt-5-mini', external_calls: 1, cost_estimate_usd: cost })
      await prisma.$executeRawUnsafe(`UPDATE platform.agent_runs SET finished_at = $2::timestamptz WHERE id = $1::uuid`, id, finishedAt)
    }
    await at('2026-11-20T11:00:00Z', 0.5) // last 24 h
    await at('2026-11-20T10:00:00Z', null) // unknown cost, last 24 h: adds nothing to a sum, exactly 1 to the last-24h count
    await at('2026-11-15T10:00:00Z', 1) // baseline
    await at('2026-11-15T18:00:00Z', 1) // baseline
    await at('2026-11-16T05:00:00Z', 1) // baseline
    await at('2026-11-16T23:00:00Z', 1) // baseline
    await at('2026-11-14T10:00:00Z', null) // unknown cost in the baseline: exactly 1 to the baseline count, and no day of its own
    await at('2026-11-10T00:00:00Z', 5) // older than 8 days: in nothing
    expect(await repo.recentSpend(HTX, NOW_FIXED)).toEqual({ last24h: 0.5, baseline: 4, baselineDays: 3, unknownLast24h: 1, unknownBaseline: 1 })
    expect(await repo.recentSpend(OTHER, NOW_FIXED)).toEqual({ last24h: 0, baseline: 0, baselineDays: 0, unknownLast24h: 0, unknownBaseline: 0 })
  })

  // Red when: a queued budget alert leaves no audit event, leaves two, or two racing finishes queue the alert twice.
  it('a budget alert row and its audit event are written together, once, however many callers race', async () => {
    const { PrismaTelegramRepository } = require('@/infrastructure/db/telegram/PrismaTelegramRepository')
    const telegram = new PrismaTelegramRepository()
    const key = `budget:${HTX}:2026-11:80`
    const since = new Date(Date.now() - 3600 * 1000)
    const rows = [{ htxCode: HTX, chatId: '1', op: 'send' as const, text: 'x', purpose: 'health' as const, healthKey: key }]
    const audit = { op: 'agent.budget.alert', subject: HTX, details: { htx_code: HTX, threshold: 80, month: '2026-11', spent: 8.2, limit: 10 }, since }
    try {
      await Promise.all([telegram.enqueue(rows, audit), telegram.enqueue(rows, audit), telegram.enqueue(rows, audit)])
      const queued = await prisma.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM platform.telegram_outbox WHERE health_key = $1`, key)
      const events = await prisma.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM audit.events WHERE op = 'agent.budget.alert' AND row_id = $1`, HTX)
      expect([queued[0].n, events[0].n]).toEqual([1, 1])
    } finally {
      await prisma.$executeRawUnsafe(`DELETE FROM platform.telegram_outbox WHERE health_key = $1`, key)
    }
  })

  // Red when: an internal-only cooperative reaches warn or exhausted through reservations.
  it('an internal model never reserves, however many runs are going', async () => {
    for (let i = 0; i < 5; i++) await startRun('ollama')
    expect(await repo.spentBetween(HTX, start, end)).toEqual({ spent: 0, reserved: 0 })
  })
})
