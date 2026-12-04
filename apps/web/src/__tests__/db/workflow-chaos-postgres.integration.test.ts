/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Chaos fixtures of the workflow run ledger (WP12-04). Runs against a throwaway Postgres with every migration applied, and only when
// WORKFLOW_RUNS_TEST_DATABASE_URL is set:
//   WORKFLOW_RUNS_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/workflow-chaos-postgres.integration.test.ts
// It never runs in the normal suite, which has no database. Its audit and outbox rows are append-only, so a run leaves them behind;
// every other row it writes is deleted by cooperative code, and the cooperatives are its own (QA<run>), so it needs no other suite.
//
// DELIVERY IS AT-LEAST-ONCE PER NOTIFICATION STEP; IDEMPOTENT AT STEP GRANULARITY. No fixture claims exactly-once: the ledger decides who
// may send and from which step on, not whether a send really arrived. C5, C8 and C15 name the limit they document. A step that was sent but
// not yet recorded is sent once more for each crash between its send and its record.
// KNOWN LIMIT, proved by no fixture (none pins it): a weekly run scheduled on a day other than Monday is replayed over the week that ended
// on its Monday, so the week in which it failed is not reported by the replay. The shipped plugin runs on Monday.
//
// Real here: PostgresWorkflowCoreStore, CoreAppNotifier (in-app rows, the Telegram queue and the budget), PrismaTelegramRepository,
// ChatSessionService on PostgresChatSessionRepository, the retry sweeper and the five /api/workflow-runs route handlers.
// Stood in for, and only at the point where a fixture injects the failure (each is named where it is used):
//   - `kill`: a Proxy that makes the process "die" before or after one call of a dependency: the call's effect stays in the database,
//     the caller never sees it return, and nothing runs afterwards (not even the catch block that records a failure).
//   - `sendFails`: the notifier throws instead of sending.   - `failFails`: recording a failure throws.   - `gate`: the notifier blocks.
//   - the session of the route handlers (`requireTenant`): there is no Keycloak here; the role and the cooperative are set per call.
// Time is simulated in two ways: the service gets an injected clock (it decides the Vietnam day and the data windows), and a lease, a
// retry time or the hourly budget is moved in the database (`now()`), so nothing here sleeps.

export {}

const url = process.env.WORKFLOW_RUNS_TEST_DATABASE_URL
// The suite writes rows: it runs only against a database on this machine.
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('WORKFLOW_RUNS_TEST_DATABASE_URL must point at 127.0.0.1 or localhost: this suite writes rows')
}
const maybe = url ? describe : describe.skip

// The only replaced module: the sign-in session. Everything behind the route handlers is real.
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))

type Key = { op: string; htxCode: string; subject: string; day: string }
type Member = { id: string; chat: string }
type World = { code: string; profileId: string; officer: Member; manager: Member; customer: string; ctx: { appId: string; htxCode: string; htxProfileId: string; manifest: Record<string, unknown> } }
type Side = { inApp: [number, number]; telegram: [number, number]; budget: number }
type Kill = { call: string; nth: number; when: 'before' | 'after' }
type Opts = { kill?: Kill; sendFails?: boolean; failFails?: boolean; gate?: { entered: () => void; open: Promise<void> } }
type Route = (request: Request, context: unknown) => Promise<Response>

const NUDGE = 'care.nudge_staff'
const FEEDBACK = 'care.feedback_request'
const DIGEST = 'care.daily_digest'
const DEMAND = 'care.demand_signals'
const EVENT_DAY = '2000-01-01'
const NONE: Side = { inApp: [0, 0], telegram: [0, 0], budget: 0 }
const BASE = 'http://web/api/workflow-runs'

const chaos = (message: string) => Object.assign(new Error(message), { code: 'CHAOS' })
const killed = () => Object.assign(new Error('the process was killed'), { code: 'KILLED' })

maybe('chaos fixtures of the workflow run ledger on a real Postgres', () => {
  jest.setTimeout(120_000)

  let prisma: import('@prisma/client').PrismaClient
  let store: import('@/infrastructure/db/workflow-core/PostgresWorkflowCoreStore').PostgresWorkflowCoreStore
  let runStore: import('@/infrastructure/db/workflow-core/PostgresWorkflowRunStore').PostgresWorkflowRunStore
  let WorkflowCoreService: typeof import('@/application/workflow-core/WorkflowCoreService').WorkflowCoreService
  let RetryDueWorkflowRuns: typeof import('@/application/workflow-core/RetryDueWorkflowRuns').RetryDueWorkflowRuns
  let notifier: import('@/infrastructure/apps/CoreAppNotifier').CoreAppNotifier
  let sessions: import('@/application/agent/session/ChatSessionService').ChatSessionService
  let telegram: import('@/infrastructure/db/telegram/PrismaTelegramRepository').PrismaTelegramRepository
  let apps: { manifestOf(appId: string): Promise<Record<string, unknown> | null>; resolveHtx(appId: string, htxCode: string): Promise<{ htxCode: string; htxProfileId: string } | null> }
  let budgetScope: string
  let budgetPerHour: number
  let tenant: jest.Mock
  let routes: { list: Route; trace: Route; workflows: Route; metrics: Route; triage: Route }

  const run = String(Date.now())
  const APP = `wf-chaos-${run.slice(-8)}`
  const MANIFEST = {
    name: 'Chaos',
    workflows: [
      { name: 'nudge', file: 'nudge.json', on: 'chat.session.idle', ops: [NUDGE] },
      { name: 'feedback', file: 'feedback.json', on: 'order.delivered', ops: [FEEDBACK] },
      { name: 'schedule', file: 'schedule.json', on: 'schedule.tick', ops: [DIGEST, DEMAND] },
    ],
  }
  const codes: string[] = []
  const profiles: string[] = []
  let seq = 0

  // ---------- reads: the traced side effects and the run row ----------
  const one = async (query: Promise<unknown>) => ((await query) as { n: number }[])[0].n
  const inApp = (userId: string) => one(prisma.$queryRaw`SELECT count(*)::int AS n FROM core.notifications WHERE recipient_id = ${userId}`)
  const queued = (chat: string) => one(prisma.$queryRaw`SELECT count(*)::int AS n FROM platform.telegram_outbox WHERE chat_id = ${chat}::bigint`)
  const slots = (code: string) => one(prisma.$queryRaw`SELECT count(*)::int AS n FROM platform.app_notifications WHERE app_id = ${budgetScope} AND htx_code = ${code}`)
  const runCount = (code: string, op?: string, day?: string) =>
    one(prisma.$queryRaw`SELECT count(*)::int AS n FROM platform.workflow_core_runs WHERE htx_code = ${code} AND (${op ?? null}::text IS NULL OR op = ${op ?? null}) AND (${day ?? null}::text IS NULL OR day = ${day ?? null}::date)`)
  /** What reached people: in-app rows and Telegram rows per recipient (officer, manager) and the hourly budget slots taken. */
  const side = async (w: World): Promise<Side> => ({
    inApp: [await inApp(w.officer.id), await inApp(w.manager.id)],
    telegram: [await queued(w.officer.chat), await queued(w.manager.chat)],
    budget: await slots(w.code),
  })
  const row = async (k: Key) =>
    (
      await prisma.$queryRaw<Record<string, unknown>[]>`
        SELECT status, attempts, failures, effects_done, outcome_reason, error_code, next_attempt_at, lease_until
        FROM platform.workflow_core_runs WHERE op = ${k.op} AND htx_code = ${k.htxCode} AND subject = ${k.subject} AND day = ${k.day}::date`
    )[0]
  const idOf = async (k: Key) =>
    (await prisma.$queryRaw<{ id: string }[]>`SELECT id::text AS id FROM platform.workflow_core_runs WHERE op = ${k.op} AND htx_code = ${k.htxCode} AND subject = ${k.subject} AND day = ${k.day}::date`)[0].id
  const bodies = async (userId: string) => (await prisma.$queryRaw<{ body: string }[]>`SELECT body FROM core.notifications WHERE recipient_id = ${userId} ORDER BY created_at, id`).map((r) => r.body)

  // ---------- time, moved in the database ----------
  const expireLease = (k: Key) =>
    prisma.$executeRaw`UPDATE platform.workflow_core_runs SET lease_until = now() - interval '1 second' WHERE op = ${k.op} AND htx_code = ${k.htxCode} AND subject = ${k.subject} AND day = ${k.day}::date`
  const makeDue = (k: Key) =>
    prisma.$executeRaw`UPDATE platform.workflow_core_runs SET next_attempt_at = now() - interval '1 second' WHERE op = ${k.op} AND htx_code = ${k.htxCode} AND subject = ${k.subject} AND day = ${k.day}::date`
  const fillBudget = (w: World, n: number) =>
    prisma.$executeRaw`INSERT INTO platform.app_notifications (app_id, htx_code, title, channels) SELECT ${budgetScope}, ${w.code}, 'seed', ARRAY['in_app'] FROM generate_series(1, ${n}::int)`
  const emptyBudget = (w: World) => prisma.$executeRaw`DELETE FROM platform.app_notifications WHERE app_id = ${budgetScope} AND htx_code = ${w.code}`
  const ageBudget = (w: World) => prisma.$executeRaw`UPDATE platform.app_notifications SET created_at = now() - interval '61 minutes' WHERE app_id = ${budgetScope} AND htx_code = ${w.code}`

  // ---------- the services under test ----------
  /**
   * The real service on the real store, notifier, session service and Telegram queue, with the clock set to `nowIso` and one failure
   * injected when asked. `kill` makes the process die around one call: a Proxy over each dependency counts calls by name
   * ("store.markEffect", "notifier.send", "telegram.enqueue" ...); at the chosen one the call runs (or does not) and then every call throws.
   */
  const build = (nowIso: string, o: Opts = {}) => {
    const state = { dead: false, counts: {} as Record<string, number> }
    const guard = <T extends object>(target: T, label: string): T =>
      new Proxy(target, {
        get(obj, prop, receiver) {
          const value = Reflect.get(obj, prop, receiver)
          if (typeof value !== 'function' || typeof prop !== 'string') return value
          return async (...args: unknown[]) => {
            if (state.dead) throw killed()
            const name = `${label}.${prop}`
            const n = (state.counts[name] = (state.counts[name] ?? 0) + 1)
            const hit = o.kill !== undefined && o.kill.call === name && o.kill.nth === n
            if (hit && o.kill?.when === 'before') {
              state.dead = true
              throw killed()
            }
            const result = await value.apply(obj, args)
            if (hit) {
              state.dead = true
              throw killed()
            }
            return result
          }
        },
      })
    const baseStore = o.failFails ? Object.assign(Object.create(store), { fail: async () => { throw chaos('the failure could not be recorded') } }) : store
    const send: import('@/domain/apps/ports/AppNotifier').AppNotifier['send'] = o.sendFails
      ? async () => { throw chaos('the notification channel is down') }
      : o.gate
        ? async (...args) => {
            o.gate?.entered()
            await o.gate?.open
            return notifier.send(...args)
          }
        : (...args) => notifier.send(...args)
    return new WorkflowCoreService({ store: guard(baseStore, 'store'), notifier: guard({ send }, 'notifier'), sessions: guard(sessions, 'sessions'), telegram: guard(telegram, 'telegram'), now: () => new Date(nowIso) })
  }
  const sweeper = (nowIso: string, o: Opts = {}) => new RetryDueWorkflowRuns({ store, service: build(nowIso, o), apps })

  // ---------- seeds: one cooperative per fixture ----------
  const world = async (): Promise<World> => {
    const i = ++seq
    const code = `QA${run.slice(-8)}${i}`
    const profileId = `chaos-p-${code}`
    const chat = (n: number) => String(Number(run) * 100 + i * 10 + n) // invented ids, unique per run and cooperative
    const member = (role: 'officer' | 'manager', n: number): Member => ({ id: `chaos-${role}-${code}`, chat: chat(n) })
    const officer = member('officer', 1)
    const manager = member('manager', 2)
    codes.push(code)
    profiles.push(profileId)
    await prisma.$executeRaw`INSERT INTO core.htx_profiles (id, name, address, htx_code, updated_at) VALUES (${profileId}, ${`Chè Mẫu ${i}`}, 'x', ${code}, now())`
    for (const [m, role] of [[officer, 'officer'], [manager, 'manager']] as const) {
      await prisma.$executeRaw`INSERT INTO core.htx_memberships (id, keycloak_user_id, htx_profile_id, roles, updated_at) VALUES (${`chaos-m-${role}-${code}`}, ${m.id}, ${profileId}, ${[role]}::text[], now())`
      await prisma.$executeRaw`
        INSERT INTO platform.telegram_links (kind, user_id, user_name, role, htx_code, telegram_user_id, chat_id)
        VALUES ('user', ${m.id}, ${`Người dùng mẫu ${role}`}, ${role}, ${code}, ${m.chat}::bigint, ${m.chat}::bigint)`
    }
    await prisma.$executeRaw`INSERT INTO platform.agent_settings (htx_code, agent, enabled) VALUES (${code}, 'customer_care', true)`
    await prisma.$executeRaw`INSERT INTO platform.app_enablements (app_id, htx_code, enabled_by) VALUES (${APP}, ${code}, 'chaos')`
    return { code, profileId, officer, manager, customer: chat(3), ctx: { appId: APP, htxCode: code, htxProfileId: profileId, manifest: MANIFEST } }
  }
  /** A sales session on Telegram whose last message is the customer's; `lastMessageAt` is a fixed instant so the simulated clock decides what is recent. */
  const session = async (w: World, o: { status?: string; lastMessageAt?: string; external?: string } = {}) => {
    const at = o.lastMessageAt ?? '2026-12-03T10:00:00Z'
    const rows = await prisma.$queryRaw<{ id: string }[]>`
      INSERT INTO platform.chat_sessions (htx_code, channel, external_user_id, workflow_kind, status, last_message_at, turn_count)
      VALUES (${w.code}, 'telegram', ${o.external ?? w.customer}, 'sales', ${o.status ?? 'open'}, ${at}::timestamptz, 1) RETURNING id::text AS id`
    await prisma.$executeRaw`INSERT INTO platform.chat_messages (session_id, htx_code, turn_index, role, content, created_at) VALUES (${rows[0].id}::uuid, ${w.code}, 1, 'user', 'Xin chào', ${at}::timestamptz)`
    return rows[0].id
  }
  const emit = async (w: World, topic: string, sessionId: string) => {
    const rows = await prisma.$queryRaw<{ id: bigint }[]>`SELECT core.emit_event(${topic}, ${w.code}, ${sessionId}, ${JSON.stringify({ session_id: sessionId })}::jsonb) AS id`
    return Number(rows[0].id)
  }
  /** A waiting customer session and the outbox event that says so. */
  const nudgeScene = async (w: World, external?: string) => {
    const sessionId = await session(w, { external })
    const eventId = await emit(w, 'chat.session.idle', sessionId)
    const key: Key = { op: NUDGE, htxCode: w.code, subject: `event:${eventId}`, day: EVENT_DAY }
    return { sessionId, eventId, key }
  }
  const scheduleKey = (w: World, op: string, day: string): Key => ({ op, htxCode: w.code, subject: op === DIGEST ? 'digest' : 'demand', day })
  /** A product asked in a sales session, written the way the reply writer stores it (the first part of an answer). */
  const demandMessage = async (w: World, sessionId: string, turn: number, name: string, at: string) => {
    await prisma.$executeRaw`INSERT INTO platform.chat_messages (session_id, htx_code, turn_index, role, content, intent, created_at) VALUES (${sessionId}::uuid, ${w.code}, ${turn}, 'user', 'Hỏi sản phẩm', NULL, ${at}::timestamptz)`
    await prisma.$executeRaw`
      INSERT INTO platform.chat_messages (session_id, htx_code, turn_index, role, content, intent, created_at)
      VALUES (${sessionId}::uuid, ${w.code}, ${turn + 1}, 'assistant', 'Trả lời', ${JSON.stringify({ intent: 'product', product: `p-${turn}`, product_name: name })}::jsonb, ${at}::timestamptz)`
  }

  // ---------- the manager's routes (C11, C12, C13) ----------
  const setSwitches = (runs?: string, retry?: string) => {
    for (const [name, value] of [['DXOS_WORKFLOW_RUNS', runs], ['DXOS_WORKFLOW_RETRY', retry]] as const) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
  const as = (w: World, role: 'manager' | 'officer') => tenant.mockResolvedValue({ userId: `chaos-${role}-${w.code}`, role, htxCode: w.code, htxProfileId: w.profileId })
  const triageRequest = (id: string, body: unknown) => new Request(`${BASE}/${id}/triage`, { method: 'POST', body: JSON.stringify(body) })
  const triage = async (w: World, id: string, action: 'retry' | 'dismiss', role: 'manager' | 'officer' = 'manager') => {
    as(w, role)
    const res = await routes.triage(triageRequest(id, { action, reason_code: 'fixed_upstream' }), { params: Promise.resolve({ id }) })
    return { status: res.status, body: (await res.json()) as { data?: Record<string, unknown>; error?: { code: string } } }
  }
  const allRoutes = (id: string) => [
    routes.list(new Request(BASE), {}),
    routes.trace(new Request(`${BASE}/trace?correlationId=outbox:1`), {}),
    routes.workflows(new Request(`${BASE}/workflows`), {}),
    routes.metrics(new Request(`${BASE}/metrics`), {}),
    routes.triage(triageRequest(id, { action: 'dismiss', reason_code: 'not_needed' }), { params: Promise.resolve({ id }) }),
  ]
  const statuses = async (id: string) => (await Promise.all(allRoutes(id))).map((r) => r.status)

  beforeAll(async () => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    const { PostgresWorkflowCoreStore } = require('@/infrastructure/db/workflow-core/PostgresWorkflowCoreStore')
    const { PostgresWorkflowRunStore } = require('@/infrastructure/db/workflow-core/PostgresWorkflowRunStore')
    const service = require('@/application/workflow-core/WorkflowCoreService')
    const { CoreAppNotifier } = require('@/infrastructure/apps/CoreAppNotifier')
    const { ChatSessionService } = require('@/application/agent/session/ChatSessionService')
    const { PostgresChatSessionRepository } = require('@/infrastructure/db/agent/PostgresChatSessionRepository')
    const { PrismaTelegramRepository } = require('@/infrastructure/db/telegram/PrismaTelegramRepository')
    const { defaultWorkflowCallerDeps, resolveWorkflowHtx } = require('@/lib/api/internal-workflow-auth')
    store = new PostgresWorkflowCoreStore()
    runStore = new PostgresWorkflowRunStore()
    WorkflowCoreService = service.WorkflowCoreService
    budgetScope = service.CARE_NOTIFY_BUDGET.scope
    budgetPerHour = service.CARE_NOTIFY_BUDGET.perHour
    RetryDueWorkflowRuns = require('@/application/workflow-core/RetryDueWorkflowRuns').RetryDueWorkflowRuns
    notifier = new CoreAppNotifier()
    sessions = new ChatSessionService(new PostgresChatSessionRepository())
    telegram = new PrismaTelegramRepository()
    // The same two reads the retry route uses: the installed manifest and the cooperative with the app enabled.
    apps = { manifestOf: async (appId) => (await defaultWorkflowCallerDeps.findApp(appId))?.manifest ?? null, resolveHtx: (appId, code) => resolveWorkflowHtx(appId, code) }
    tenant = require('@/lib/api/tenant').requireTenant
    routes = {
      list: require('@/app/api/workflow-runs/route').GET,
      trace: require('@/app/api/workflow-runs/trace/route').GET,
      workflows: require('@/app/api/workflow-runs/workflows/route').GET,
      metrics: require('@/app/api/workflow-runs/metrics/route').GET,
      triage: require('@/app/api/workflow-runs/[id]/triage/route').POST,
    }
    await prisma.$executeRaw`INSERT INTO platform.installed_apps (id, name, version, menu, manifest) VALUES (${APP}, 'Chaos', '1.0.0', '[]', ${JSON.stringify(MANIFEST)}::jsonb)`
  })

  afterEach(() => setSwitches())

  afterAll(async () => {
    // Only this suite's rows: its cooperatives, its users and its app. The audit and outbox rows are append-only and stay.
    await prisma.$executeRaw`DELETE FROM core.notifications WHERE htx_profile_id = ANY(${profiles}::text[]) OR recipient_id LIKE ${`chaos-%-QA${run.slice(-8)}%`}`
    await prisma.$executeRaw`DELETE FROM platform.telegram_outbox WHERE htx_code = ANY(${codes}::text[])`
    await prisma.$executeRaw`DELETE FROM platform.telegram_links WHERE htx_code = ANY(${codes}::text[])`
    await prisma.$executeRaw`DELETE FROM platform.app_notifications WHERE htx_code = ANY(${codes}::text[])`
    await prisma.$executeRaw`DELETE FROM platform.workflow_core_runs WHERE htx_code = ANY(${codes}::text[])`
    await prisma.$executeRaw`DELETE FROM platform.chat_sessions WHERE htx_code = ANY(${codes}::text[])`
    await prisma.$executeRaw`DELETE FROM platform.agent_settings WHERE htx_code = ANY(${codes}::text[])`
    await prisma.$executeRaw`DELETE FROM platform.app_enablements WHERE app_id = ${APP}`
    await prisma.$executeRaw`DELETE FROM platform.installed_apps WHERE id = ${APP}`
    await prisma.$executeRaw`DELETE FROM core.htx_memberships WHERE htx_profile_id = ANY(${profiles}::text[])`
    await prisma.$executeRaw`DELETE FROM core.htx_profiles WHERE id = ANY(${profiles}::text[])`
    await prisma.$disconnect()
  })

  it('crash at 23:59:30 Vietnam time, replay at 00:00:30 the next day, is one run', async () => {
    const w = await world()
    const s = await nudgeScene(w)
    expect(await side(w)).toEqual(NONE)
    // Injection: the process dies on its first notification, before it sends anything (kill before notifier.send #1).
    const doomed = build('2026-12-03T16:59:30Z', { kill: { call: 'notifier.send', nth: 1, when: 'before' } })
    await expect(doomed.run(NUDGE, w.ctx, { eventId: s.eventId })).rejects.toMatchObject({ code: 'KILLED' })
    expect(await row(s.key)).toMatchObject({ status: 'running', attempts: 1, failures: 0, effects_done: 0 })
    expect(await side(w)).toEqual(NONE)
    await expireLease(s.key)
    // 00:00:30 on the next Vietnam day: the sweeper replays the run under its own key.
    expect(await sweeper('2026-12-03T17:00:30Z').execute(w.code, 20)).toEqual({ picked: 1, results: [{ op: NUDGE, day: EVENT_DAY, status: 'done' }] })
    expect(await side(w)).toEqual({ inApp: [1, 1], telegram: [1, 1], budget: 2 })
    expect(await row(s.key)).toMatchObject({ status: 'done', attempts: 2, failures: 0, effects_done: 2 })
    expect(await runCount(w.code, NUDGE)).toBe(1) // one run, still keyed by the event, not by the day
    // The same event delivered again straight through the service on the next Vietnam day (no stored replay day to lean on): a duplicate.
    const settled = { side: await side(w), row: await row(s.key) }
    expect(await build('2026-12-03T17:00:30Z').run(NUDGE, w.ctx, { eventId: s.eventId })).toMatchObject({ status: 'duplicate' })
    expect(await runCount(w.code, NUDGE)).toBe(1)
    expect({ side: await side(w), row: await row(s.key) }).toEqual(settled)
  })

  it('a failed digest of day D replayed after midnight sends nothing for D and leaves D+1 alone', async () => {
    const w = await world()
    await session(w, { lastMessageAt: '2026-12-03T16:00:00Z' })
    const D = '2026-12-03'
    const D1 = '2026-12-04'
    expect(await side(w)).toEqual(NONE)
    // Injection: the notifier throws at 23:58 Vietnam time on day D.
    await expect(build('2026-12-03T16:58:00Z', { sendFails: true }).run(DIGEST, w.ctx, {})).rejects.toMatchObject({ code: 'CHAOS' })
    expect(await row(scheduleKey(w, DIGEST, D))).toMatchObject({ status: 'failed', attempts: 1, failures: 1, effects_done: 0, error_code: 'CHAOS' })
    await makeDue(scheduleKey(w, DIGEST, D))
    // 00:02 on D+1: the figures of day D cannot be rebuilt, so the replay ends and sends nothing.
    expect(await sweeper('2026-12-03T17:02:00Z').execute(w.code, 20)).toEqual({ picked: 1, results: [{ op: DIGEST, day: D, status: 'skipped' }] })
    expect(await side(w)).toEqual(NONE) // 0 digest notifications for D
    expect(await row(scheduleKey(w, DIGEST, D))).toMatchObject({ status: 'skipped', attempts: 2, failures: 1, effects_done: 0, outcome_reason: 'replay_window_unavailable' })
    expect(await runCount(w.code, DIGEST, D1)).toBe(0) // the replay did not touch the key of D+1
    // The 18:00 run of D+1 is its own run and sends its own digest.
    expect(await build('2026-12-04T11:00:00Z').run(DIGEST, w.ctx, {})).toMatchObject({ status: 'done' })
    expect(await side(w)).toEqual({ inApp: [0, 1], telegram: [0, 1], budget: 1 })
    expect(await row(scheduleKey(w, DIGEST, D1))).toMatchObject({ status: 'done', attempts: 1, failures: 0, effects_done: 1 })
    expect(await row(scheduleKey(w, DIGEST, D))).toMatchObject({ status: 'skipped', attempts: 2 }) // and D stays as the replay left it
  })

  it('a failed Monday weekly run replayed after midnight keeps its week key and reports its own week', async () => {
    // Dates (UTC / Vietnam time = UTC+7). Key Monday 30 Nov: the run fires Mon 30 Nov 00:00Z = 07:00 and reports the 7 days that end with that
    // Vietnam day, the window [Mon 23 Nov 17:00Z = Tue 24 Nov 00:00, Mon 30 Nov 17:00Z = Tue 1 Dec 00:00).
    //   Fri 27 Nov 05:00Z (12:00)  Sen   inside the window      -> reported under key 30 Nov
    //   Tue  1 Dec 05:00Z (12:00)  Lài   after the window       -> never under key 30 Nov
    //   Thu  3 Dec 05:00Z (12:00)  Quế   after the window       -> never under key 30 Nov
    // The replay runs Wed 2 Dec 01:00Z = 08:00, well after the window, so "the 7 days up to now" (Wed 25 Nov 01:00Z .. Wed 2 Dec 01:00Z)
    // would include Lài and turn this red. Key Monday 7 Dec fires Mon 7 Dec 00:00Z = 07:00 and reports [Mon 30 Nov 00:00Z, Mon 7 Dec 00:00Z):
    // Lài and Quế, not Sen.
    const w = await world()
    const sessionId = await session(w, { lastMessageAt: '2026-12-03T05:00:00Z' })
    await demandMessage(w, sessionId, 2, 'Chè Mẫu Sen', '2026-11-27T05:00:00Z')
    await demandMessage(w, sessionId, 4, 'Chè Mẫu Lài', '2026-12-01T05:00:00Z')
    await demandMessage(w, sessionId, 6, 'Chè Mẫu Quế', '2026-12-03T05:00:00Z')
    const OLD_KEY = '2026-11-30'
    const NEW_KEY = '2026-12-07'
    expect(await side(w)).toEqual(NONE)
    // Injection: the notifier throws on the shipped schedule, Monday 07:00 Vietnam time.
    await expect(build('2026-11-30T00:00:00Z', { sendFails: true }).run(DEMAND, w.ctx, {})).rejects.toMatchObject({ code: 'CHAOS' })
    expect(await row(scheduleKey(w, DEMAND, OLD_KEY))).toMatchObject({ status: 'failed', attempts: 1, failures: 1 })
    await makeDue(scheduleKey(w, DEMAND, OLD_KEY))
    // Wednesday 08:00 Vietnam time: the replay keeps the Monday key and reads the window that ends with that Vietnam day.
    expect(await sweeper('2026-12-02T01:00:00Z').execute(w.code, 20)).toEqual({ picked: 1, results: [{ op: DEMAND, day: OLD_KEY, status: 'done' }] })
    expect(await side(w)).toEqual({ inApp: [0, 1], telegram: [0, 1], budget: 1 })
    const afterReplay = await bodies(w.manager.id)
    expect(afterReplay[0]).toContain('Chè Mẫu Sen')
    expect(afterReplay[0]).not.toContain('Chè Mẫu Lài') // nothing dated after the key's day under the old key
    expect(afterReplay[0]).not.toContain('Chè Mẫu Quế')
    expect(await row(scheduleKey(w, DEMAND, OLD_KEY))).toMatchObject({ status: 'done', attempts: 2, failures: 1, effects_done: 1 })
    expect(await runCount(w.code, DEMAND, NEW_KEY)).toBe(0)
    // Monday 7 December 07:00: the next week's own run, under its own key.
    expect(await build('2026-12-07T00:00:00Z').run(DEMAND, w.ctx, {})).toMatchObject({ status: 'done' })
    expect(await side(w)).toEqual({ inApp: [0, 2], telegram: [0, 2], budget: 2 }) // one budget row per week key
    const bothWeeks = await bodies(w.manager.id)
    expect(bothWeeks[1]).toContain('Chè Mẫu Lài') // the figure the replay left out is reported by the next key
    expect(bothWeeks[1]).toContain('Chè Mẫu Quế')
    expect(bothWeeks[1]).not.toContain('Chè Mẫu Sen')
    expect(await row(scheduleKey(w, DEMAND, NEW_KEY))).toMatchObject({ status: 'done', attempts: 1, failures: 0, effects_done: 1 })
    expect(await row(scheduleKey(w, DEMAND, OLD_KEY))).toMatchObject({ status: 'done', attempts: 2 })
    expect(await runCount(w.code, DEMAND)).toBe(2)
  })

  it('kill between notification 1 and 2 resends only 2', async () => {
    const w = await world()
    const s = await nudgeScene(w)
    expect(await side(w)).toEqual(NONE)
    // Injection: the process dies right after the ledger recorded notification 1 (kill after store.markEffect #1).
    const doomed = build('2026-12-03T10:00:00Z', { kill: { call: 'store.markEffect', nth: 1, when: 'after' } })
    await expect(doomed.run(NUDGE, w.ctx, { eventId: s.eventId })).rejects.toMatchObject({ code: 'KILLED' })
    expect(await side(w)).toEqual({ inApp: [1, 0], telegram: [1, 0], budget: 1 })
    expect(await row(s.key)).toMatchObject({ status: 'running', attempts: 1, failures: 0, effects_done: 1 })
    // While the lease is live a redelivery is a duplicate.
    expect(await build('2026-12-03T10:00:30Z').run(NUDGE, w.ctx, { eventId: s.eventId })).toMatchObject({ status: 'duplicate' })
    expect(await side(w)).toEqual({ inApp: [1, 0], telegram: [1, 0], budget: 1 })
    await expireLease(s.key)
    expect(await build('2026-12-03T10:06:00Z').run(NUDGE, w.ctx, { eventId: s.eventId })).toMatchObject({ status: 'done' })
    expect(await side(w)).toEqual({ inApp: [1, 1], telegram: [1, 1], budget: 2 }) // the officer was not asked twice
    expect(await row(s.key)).toMatchObject({ status: 'done', attempts: 2, failures: 0, effects_done: 2 })
  })

  it('kill inside one send repeats at most that step (at-least-once)', async () => {
    const w = await world()
    const s = await nudgeScene(w)
    expect(await side(w)).toEqual(NONE)
    // Injection: the notifier wrote its rows, then the process died before the ledger recorded the step (kill after notifier.send #1).
    const doomed = build('2026-12-03T10:00:00Z', { kill: { call: 'notifier.send', nth: 1, when: 'after' } })
    await expect(doomed.run(NUDGE, w.ctx, { eventId: s.eventId })).rejects.toMatchObject({ code: 'KILLED' })
    expect(await side(w)).toEqual({ inApp: [1, 0], telegram: [1, 0], budget: 1 })
    expect(await row(s.key)).toMatchObject({ status: 'running', attempts: 1, failures: 0, effects_done: 0 }) // the step is not recorded
    await expireLease(s.key)
    expect(await build('2026-12-03T10:06:00Z').run(NUDGE, w.ctx, { eventId: s.eventId })).toMatchObject({ status: 'done' })
    // THE LIMIT, documented and not a defect: a step that was sent but not recorded is sent again, one more copy of that step for each crash
    // between its send and its record (one crash here, so 2). Every other step has exactly 1. The send and its record cannot share a
    // transaction (two repositories). The 2 is the documented limit of today: a later improvement of the product changes it on purpose.
    expect(await side(w)).toEqual({ inApp: [2, 1], telegram: [2, 1], budget: 3 })
    expect(await row(s.key)).toMatchObject({ status: 'done', attempts: 2, failures: 0, effects_done: 2 })
  })

  it('five concurrent deliveries of one event make one run', async () => {
    const w = await world()
    const s = await nudgeScene(w)
    expect(await side(w)).toEqual(NONE)
    const results = await Promise.all(Array.from({ length: 5 }, () => build('2026-12-03T10:00:00Z').run(NUDGE, w.ctx, { eventId: s.eventId })))
    expect(results.map((r) => r.status).sort()).toEqual(['done', 'duplicate', 'duplicate', 'duplicate', 'duplicate'])
    expect(await side(w)).toEqual({ inApp: [1, 1], telegram: [1, 1], budget: 2 })
    expect(await row(s.key)).toMatchObject({ status: 'done', attempts: 1, failures: 0, effects_done: 2 })
    expect(await runCount(w.code, NUDGE)).toBe(1)
  })

  it('redelivery after done is a duplicate', async () => {
    const w = await world()
    const s = await nudgeScene(w)
    expect(await build('2026-12-03T10:00:00Z').run(NUDGE, w.ctx, { eventId: s.eventId })).toMatchObject({ status: 'done' })
    const before = { side: await side(w), row: await row(s.key) }
    expect(before.side).toEqual({ inApp: [1, 1], telegram: [1, 1], budget: 2 })
    // The outbox sends the same event again (the dispatcher crashed before it advanced), the next day.
    expect(await build('2026-12-04T10:00:00Z').run(NUDGE, w.ctx, { eventId: s.eventId })).toMatchObject({ status: 'duplicate' })
    expect(await sweeper('2026-12-04T10:05:00Z').execute(w.code, 20)).toEqual({ picked: 0, results: [] }) // a done run is never due
    expect({ side: await side(w), row: await row(s.key) }).toEqual(before)
    expect(before.row).toMatchObject({ status: 'done', attempts: 1, failures: 0, effects_done: 2 })
  })

  it('a run slower than its lease is taken over and the slow finish is fenced', async () => {
    const w = await world()
    const s = await nudgeScene(w)
    expect(await side(w)).toEqual(NONE)
    // Injection: the first worker's notifier blocks on a gate before it sends (a slow downstream).
    let entered!: () => void
    const enteredFirst = new Promise<void>((resolve) => (entered = resolve))
    let release!: () => void
    const open = new Promise<void>((resolve) => (release = resolve))
    const slow = build('2026-12-03T10:00:00Z', { gate: { entered, open } }).run(NUDGE, w.ctx, { eventId: s.eventId })
    await enteredFirst
    expect(await row(s.key)).toMatchObject({ status: 'running', attempts: 1, effects_done: 0 })
    await expireLease(s.key) // the lease ran out while the worker was blocked
    expect(await build('2026-12-03T10:06:00Z').run(NUDGE, w.ctx, { eventId: s.eventId })).toMatchObject({ status: 'done' })
    expect(await side(w)).toEqual({ inApp: [1, 1], telegram: [1, 1], budget: 2 })
    release()
    // The slow worker wakes up: its send lands (the documented at-least-once copy of the step it was on), its record is fenced.
    expect(await slow).toMatchObject({ status: 'duplicate' })
    expect(await store.markEffect(s.key, 1, 2)).toBe(false)
    expect(await store.finish(s.key, 1, { status: 'done' })).toBe(false)
    expect(await store.fail(s.key, 1, 'Late')).toBe('fenced')
    expect(await side(w)).toEqual({ inApp: [2, 1], telegram: [2, 1], budget: 3 }) // the documented limit of today (one crash, one more copy of that step); an improvement changes this number on purpose
    expect(await row(s.key)).toMatchObject({ status: 'done', attempts: 2, failures: 0, effects_done: 2, error_code: null }) // the state is attempt 2's
  })

  it('partial delivery under the budget resumes at the limited step', async () => {
    const w = await world()
    const s = await nudgeScene(w)
    await fillBudget(w, budgetPerHour - 1)
    expect(await side(w)).toEqual({ ...NONE, budget: budgetPerHour - 1 })
    // Notification 1 takes the last slot; notification 2 finds the budget full.
    expect(await build('2026-12-03T10:00:00Z').run(NUDGE, w.ctx, { eventId: s.eventId })).toMatchObject({ status: 'limited', reason: 'rate_limited' })
    expect(await side(w)).toEqual({ inApp: [1, 0], telegram: [1, 0], budget: budgetPerHour })
    expect(await row(s.key)).toMatchObject({ status: 'limited', attempts: 1, failures: 0, effects_done: 1 })
    // An hour later the slots are free: the sweeper resumes at step 2 and does not send step 1 again.
    await ageBudget(w)
    await makeDue(s.key)
    expect(await sweeper('2026-12-03T11:05:00Z').execute(w.code, 20)).toEqual({ picked: 1, results: [{ op: NUDGE, day: EVENT_DAY, status: 'done' }] })
    expect(await side(w)).toEqual({ inApp: [1, 1], telegram: [1, 1], budget: budgetPerHour + 1 })
    expect(await row(s.key)).toMatchObject({ status: 'done', attempts: 2, failures: 0, effects_done: 2 })
  })

  it('a full budget writes no in-app row and takes no slot', async () => {
    const w = await world()
    const s = await nudgeScene(w)
    await fillBudget(w, budgetPerHour)
    const before = await side(w)
    expect(before).toEqual({ ...NONE, budget: budgetPerHour })
    expect(await build('2026-12-03T10:00:00Z').run(NUDGE, w.ctx, { eventId: s.eventId })).toMatchObject({ status: 'limited', reason: 'rate_limited' })
    expect(await side(w)).toEqual(before) // still 120 slots, no in-app row, no Telegram row
    expect(await row(s.key)).toMatchObject({ status: 'limited', attempts: 1, failures: 0, effects_done: 0 })
  })

  it('wrong tenant: event of A with htx B is refused before any run', async () => {
    const a = await world()
    const b = await world()
    const s = await nudgeScene(a)
    // Injection: the notifier throws once, so that A has a failed run that is due.
    await expect(build('2026-12-03T10:00:00Z', { sendFails: true }).run(NUDGE, a.ctx, { eventId: s.eventId })).rejects.toMatchObject({ code: 'CHAOS' })
    await makeDue(s.key)
    const runId = await idOf(s.key)
    const before = { a: await side(a), b: await side(b), runsB: await runCount(b.code), rowA: await row(s.key) }
    expect(before).toMatchObject({ a: NONE, b: NONE, runsB: 0, rowA: { status: 'failed', attempts: 1, failures: 1, effects_done: 0 } })
    // The outbox event of A, delivered with the body of B.
    await expect(build('2026-12-03T10:05:00Z').run(NUDGE, b.ctx, { eventId: s.eventId })).rejects.toMatchObject({ code: 'EVENT_NOT_FOUND' })
    expect(await runCount(b.code)).toBe(0)
    // B's sweeper never lists A's due run, and B's manager cannot triage it: 404, as for an id that does not exist.
    expect((await store.dueRuns(a.code, 50)).map((d) => d.subject)).toEqual([s.key.subject])
    expect(await store.dueRuns(b.code, 50)).toEqual([])
    expect(await sweeper('2026-12-03T10:06:00Z').execute(b.code, 20)).toEqual({ picked: 0, results: [] })
    expect(await runStore.triage(b.code, runId, 'chaos-manager-b', 'dismiss', 'other')).toEqual({ outcome: 'not_found' })
    setSwitches('1', '1')
    const viaRoute = await triage(b, runId, 'dismiss')
    expect(viaRoute.status).toBe(404)
    expect(await runCount(b.code)).toBe(0)
    expect({ a: await side(a), b: await side(b), rowA: await row(s.key) }).toEqual({ a: before.a, b: before.b, rowA: before.rowA })
  })

  it('permissions and switches', async () => {
    const w = await world()
    const s = await nudgeScene(w)
    await expect(build('2026-12-03T10:00:00Z', { sendFails: true }).run(NUDGE, w.ctx, { eventId: s.eventId })).rejects.toMatchObject({ code: 'CHAOS' })
    // A real dead letter, as a manager would find it.
    await prisma.$executeRaw`UPDATE platform.workflow_core_runs SET status = 'dead_letter', failures = 12, attempts = 12, next_attempt_at = NULL WHERE op = ${s.key.op} AND htx_code = ${s.key.htxCode} AND subject = ${s.key.subject}`
    const id = await idOf(s.key)
    const before = { side: await side(w), row: await row(s.key) }
    expect(before.row).toMatchObject({ status: 'dead_letter', attempts: 12, failures: 12 })
    const unchanged = async () => expect({ side: await side(w), row: await row(s.key) }).toEqual(before)
    // Switch off: 404 on every route, before the session is read.
    as(w, 'manager')
    tenant.mockClear()
    setSwitches(undefined, '1')
    expect(await statuses(id)).toEqual([404, 404, 404, 404, 404])
    expect(tenant).not.toHaveBeenCalled()
    await unchanged()
    // Switch on, an officer: 403 on every route.
    setSwitches('1', '1')
    as(w, 'officer')
    expect(await statuses(id)).toEqual([403, 403, 403, 403, 403])
    await unchanged()
    // Switch on, retry off: a retry is refused with 409 RETRY_DISABLED and nothing changes.
    setSwitches('1', undefined)
    const refused = await triage(w, id, 'retry')
    expect(refused).toMatchObject({ status: 409, body: { error: { code: 'RETRY_DISABLED' } } })
    await unchanged()
    // The body is { action, reason_code } and nothing else: a free-text note is stripped, a missing reason code is a 400.
    setSwitches('1', '1')
    as(w, 'manager')
    expect((await routes.triage(triageRequest(id, { action: 'retry' }), { params: Promise.resolve({ id }) })).status).toBe(400)
    await unchanged()
    // The same manager with the switches on: the guards above were the reason, not a broken route.
    const retried = await routes.triage(triageRequest(id, { action: 'retry', reason_code: 'fixed_upstream', note: 'free text is dropped' }), { params: Promise.resolve({ id }) })
    expect(retried.status).toBe(200)
    expect(await retried.json()).toEqual({ data: { id, status: 'failed' } })
    expect((await side(w))).toEqual(before.side)
    expect(await row(s.key)).toMatchObject({ status: 'failed', attempts: 12, failures: 12, effects_done: 0 })
  })

  it('twelve failures dead-letter; redelivery does not send; triage retry gives one attempt', async () => {
    const w = await world()
    // Eleven failures mixed with skips and limited answers do not dead-letter: only a real failure counts.
    const mixed = await nudgeScene(w)
    for (let i = 1; i <= 11; i++) {
      // Injection: the notifier throws.
      await expect(build('2026-12-03T10:00:00Z', { sendFails: true }).run(NUDGE, w.ctx, { eventId: mixed.eventId })).rejects.toMatchObject({ code: 'CHAOS' })
      if (i % 2 === 1) {
        await prisma.$executeRaw`UPDATE platform.chat_sessions SET status = 'closed' WHERE id = ${mixed.sessionId}::uuid`
        expect(await build('2026-12-03T10:00:00Z').run(NUDGE, w.ctx, { eventId: mixed.eventId })).toMatchObject({ status: 'skipped', reason: 'session_closed' })
        await prisma.$executeRaw`UPDATE platform.chat_sessions SET status = 'open' WHERE id = ${mixed.sessionId}::uuid`
      } else {
        await fillBudget(w, budgetPerHour)
        expect(await build('2026-12-03T10:00:00Z').run(NUDGE, w.ctx, { eventId: mixed.eventId })).toMatchObject({ status: 'limited' })
        await emptyBudget(w)
      }
    }
    expect(await row(mixed.key)).toMatchObject({ status: 'skipped', attempts: 22, failures: 11, effects_done: 0 }) // 22 claims, 11 failures: not a dead letter
    expect(await side(w)).toEqual(NONE)

    // Twelve real failures dead-letter.
    const s = await nudgeScene(w, `${w.customer}9`)
    expect(await side(w)).toEqual(NONE)
    for (let i = 1; i <= 12; i++) {
      await expect(build('2026-12-03T10:00:00Z', { sendFails: true }).run(NUDGE, w.ctx, { eventId: s.eventId })).rejects.toMatchObject({ code: 'CHAOS' })
      expect(await row(s.key)).toMatchObject({ status: i < 12 ? 'failed' : 'dead_letter', attempts: i, failures: i, effects_done: 0 })
    }
    expect((await row(s.key)).next_attempt_at).toBeNull()
    // A redelivery with a healthy notifier is a duplicate: 0 sends while the run is a dead letter, and the sweeper does not pick it.
    expect(await build('2026-12-03T10:30:00Z').run(NUDGE, w.ctx, { eventId: s.eventId })).toMatchObject({ status: 'duplicate' })
    expect(await sweeper('2026-12-03T10:35:00Z').execute(w.code, 20)).toEqual({ picked: 0, results: [] })
    expect(await side(w)).toEqual(NONE)
    expect(await row(s.key)).toMatchObject({ status: 'dead_letter', attempts: 12, failures: 12 })

    // A manager's retry gives exactly one attempt: another failure dead-letters it again at once (13 failures, 13 attempts).
    setSwitches('1', '1')
    const id = await idOf(s.key)
    expect((await triage(w, id, 'retry')).status).toBe(200)
    expect(await row(s.key)).toMatchObject({ status: 'failed', attempts: 12, failures: 12 }) // failures kept
    expect(await sweeper('2026-12-03T11:00:00Z', { sendFails: true }).execute(w.code, 20)).toEqual({ picked: 1, results: [{ op: NUDGE, day: EVENT_DAY, status: 'failed' }] })
    expect(await row(s.key)).toMatchObject({ status: 'dead_letter', attempts: 13, failures: 13, effects_done: 0 })
    expect(await sweeper('2026-12-03T11:05:00Z').execute(w.code, 20)).toEqual({ picked: 0, results: [] }) // no second attempt without a second retry
    expect(await side(w)).toEqual(NONE)
    // A second retry, and the notifier works again: the run is delivered once.
    expect((await triage(w, id, 'retry')).status).toBe(200)
    expect(await sweeper('2026-12-03T11:10:00Z').execute(w.code, 20)).toEqual({ picked: 1, results: [{ op: NUDGE, day: EVENT_DAY, status: 'done' }] })
    expect(await side(w)).toEqual({ inApp: [1, 1], telegram: [1, 1], budget: 2 })
    expect(await row(s.key)).toMatchObject({ status: 'done', attempts: 14, failures: 13, effects_done: 2 })
  })

  it('release failure inside catch is healed by the lease', async () => {
    const w = await world()
    const s = await nudgeScene(w)
    expect(await side(w)).toEqual(NONE)
    // Injection: the notifier throws, and then recording the failure throws too (the database went away for a moment).
    await expect(build('2026-12-03T10:00:00Z', { sendFails: true, failFails: true }).run(NUDGE, w.ctx, { eventId: s.eventId })).rejects.toMatchObject({ code: 'CHAOS', message: 'the notification channel is down' }) // the original error is the one reported
    expect(await row(s.key)).toMatchObject({ status: 'running', attempts: 1, failures: 0, effects_done: 0, error_code: null })
    // The lease is still live: a redelivery is a duplicate and sends nothing.
    expect(await build('2026-12-03T10:01:00Z').run(NUDGE, w.ctx, { eventId: s.eventId })).toMatchObject({ status: 'duplicate' })
    expect(await side(w)).toEqual(NONE)
    // The lease ends: the next delivery takes the run over and sends once.
    await expireLease(s.key)
    expect(await build('2026-12-03T10:06:00Z').run(NUDGE, w.ctx, { eventId: s.eventId })).toMatchObject({ status: 'done' })
    expect(await side(w)).toEqual({ inApp: [1, 1], telegram: [1, 1], budget: 2 })
    expect(await row(s.key)).toMatchObject({ status: 'done', attempts: 2, failures: 0, effects_done: 2 })
  })

  it('the feedback marker never asks twice across crash and midnight', async () => {
    const markerRows = (w: World, sessionId: string) => one(prisma.$queryRaw`SELECT count(*)::int AS n FROM platform.workflow_core_runs WHERE op = 'care.feedback_asked' AND htx_code = ${w.code} AND subject = ${sessionId}`)
    const feedbackScene = async (w: World) => {
      const sessionId = await session(w)
      const eventId = await emit(w, 'order.delivered', sessionId)
      return { sessionId, eventId, key: { op: FEEDBACK, htxCode: w.code, subject: `event:${eventId}`, day: EVENT_DAY } as Key }
    }

    // (a) The process dies right after the marker was written and before the message was queued (kill after store.claimMarker #1).
    const a = await world()
    const sa = await feedbackScene(a)
    expect(await queued(a.customer)).toBe(0)
    const doomedA = build('2026-12-03T16:59:30Z', { kill: { call: 'store.claimMarker', nth: 1, when: 'after' } })
    await expect(doomedA.run(FEEDBACK, a.ctx, { eventId: sa.eventId })).rejects.toMatchObject({ code: 'KILLED' })
    expect(await row(sa.key)).toMatchObject({ status: 'running', attempts: 1, failures: 0 })
    expect(await markerRows(a, sa.sessionId)).toBe(1)
    await expireLease(sa.key)
    // Redelivery after midnight: the marker says "asked", so nothing is sent. THE KNOWN GAP, documented: here the customer is never asked
    // (at-most-once). Closing it needs one transaction across the session service and the Telegram repository.
    expect(await build('2026-12-03T17:00:30Z').run(FEEDBACK, a.ctx, { eventId: sa.eventId })).toMatchObject({ status: 'skipped', reason: 'already_asked' })
    expect(await queued(a.customer)).toBe(0)
    expect(await markerRows(a, sa.sessionId)).toBe(1)
    expect(await row(sa.key)).toMatchObject({ status: 'skipped', attempts: 2, failures: 0, effects_done: 0, outcome_reason: 'already_asked' })

    // (b) The process dies right after the message was queued (kill after telegram.enqueue #1): the customer is asked once, never twice.
    const b = await world()
    const sb = await feedbackScene(b)
    expect(await queued(b.customer)).toBe(0)
    const doomedB = build('2026-12-03T16:59:30Z', { kill: { call: 'telegram.enqueue', nth: 1, when: 'after' } })
    await expect(doomedB.run(FEEDBACK, b.ctx, { eventId: sb.eventId })).rejects.toMatchObject({ code: 'KILLED' })
    expect(await queued(b.customer)).toBe(1)
    expect(await markerRows(b, sb.sessionId)).toBe(1)
    await expireLease(sb.key)
    expect(await build('2026-12-03T17:00:30Z').run(FEEDBACK, b.ctx, { eventId: sb.eventId })).toMatchObject({ status: 'skipped', reason: 'already_asked' })
    expect(await queued(b.customer)).toBe(1) // at most 1 across the crash and midnight
    expect(await markerRows(b, sb.sessionId)).toBe(1)
    expect(await row(sb.key)).toMatchObject({ status: 'skipped', attempts: 2, failures: 0, effects_done: 0, outcome_reason: 'already_asked' })
  })

  it('a scheduled replay for a cooperative that turned care off sends nothing and is not picked again', async () => {
    const w = await world()
    const sessionId = await session(w, { lastMessageAt: '2026-11-27T05:00:00Z' })
    // The weekly op: it has figures to report, so without the care check its replay would send (a replayed digest never sends anyway).
    await demandMessage(w, sessionId, 2, 'Chè Mẫu Sen', '2026-11-27T05:00:00Z')
    const key = scheduleKey(w, DEMAND, '2026-11-30')
    expect(await side(w)).toEqual(NONE)
    // Injection: the notifier throws on the first run, Monday 07:00 Vietnam time.
    await expect(build('2026-11-30T00:00:00Z', { sendFails: true }).run(DEMAND, w.ctx, {})).rejects.toMatchObject({ code: 'CHAOS' })
    expect(await row(key)).toMatchObject({ status: 'failed', attempts: 1, failures: 1 })
    // The cooperative turns customer care off, then the run falls due.
    await prisma.$executeRaw`UPDATE platform.agent_settings SET enabled = false WHERE htx_code = ${w.code} AND agent = 'customer_care'`
    await makeDue(key)
    expect(await sweeper('2026-11-30T17:01:00Z').execute(w.code, 20)).toEqual({ picked: 1, results: [{ op: DEMAND, day: '2026-11-30', status: 'skipped' }] })
    expect(await side(w)).toEqual(NONE)
    expect(await row(key)).toMatchObject({ status: 'skipped', attempts: 2, failures: 1, effects_done: 0, outcome_reason: 'care_off' })
    // Not picked again, now or later.
    expect(await sweeper('2026-11-30T17:10:00Z').execute(w.code, 20)).toEqual({ picked: 0, results: [] })
    expect(await store.dueRuns(w.code, 50)).toEqual([])
    expect(await row(key)).toMatchObject({ status: 'skipped', attempts: 2 })
  })
})
