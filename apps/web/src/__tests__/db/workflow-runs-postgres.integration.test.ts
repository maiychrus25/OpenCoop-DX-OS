/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with every migration applied, and only when WORKFLOW_RUNS_TEST_DATABASE_URL is set:
//   WORKFLOW_RUNS_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/workflow-runs-postgres.integration.test.ts
// It never runs in the normal suite, which has no database. Delivery is at-least-once per notification step: the ledger decides who may
// send and from which step, not whether a send really arrived.

export {}

const url = process.env.WORKFLOW_RUNS_TEST_DATABASE_URL
// The suite writes rows: it runs only against a database on this machine.
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('WORKFLOW_RUNS_TEST_DATABASE_URL must point at 127.0.0.1 or localhost: this suite writes rows')
}
const maybe = url ? describe : describe.skip

maybe('the workflow run ledger on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let store: import('@/infrastructure/db/workflow-core/PostgresWorkflowCoreStore').PostgresWorkflowCoreStore
  let consts: typeof import('@/domain/workflow-core/ops')

  const run = String(Date.now())
  const meta = { eventId: 7, appId: 'wf-ledger-app' }
  let n = 0
  const keyOf = () => ({ op: 'care.nudge_staff', htxCode: `WR${run.slice(-8)}`, subject: `event:${run}${++n}`, day: '2000-01-01' })
  type K = ReturnType<typeof keyOf>
  const row = async (k: K) =>
    (
      await prisma.$queryRaw<Record<string, unknown>[]>`
        SELECT status, attempts, failures, effects_done, error_code, outcome_reason, event_id, app_id, app_version, lease_until, next_attempt_at, finished_at
        FROM platform.workflow_core_runs WHERE op = ${k.op} AND htx_code = ${k.htxCode} AND subject = ${k.subject} AND day = ${k.day}::date`
    )[0]
  const expireLease = (k: K) =>
    prisma.$executeRaw`UPDATE platform.workflow_core_runs SET lease_until = now() - interval '1 second' WHERE op = ${k.op} AND htx_code = ${k.htxCode} AND subject = ${k.subject}`
  const force = (k: K, status: string) =>
    prisma.$executeRawUnsafe(`UPDATE platform.workflow_core_runs SET status = '${status}' WHERE htx_code = '${k.htxCode}' AND subject = '${k.subject}'`)

  beforeAll(async () => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    const { PostgresWorkflowCoreStore } = require('@/infrastructure/db/workflow-core/PostgresWorkflowCoreStore')
    store = new PostgresWorkflowCoreStore()
    consts = require('@/domain/workflow-core/ops')
    await prisma.$executeRawUnsafe(
      `INSERT INTO platform.installed_apps (id, name, version, menu, manifest) VALUES ('wf-ledger-app', 'Ledger', '3.4.5', '[]', '{}') ON CONFLICT (id) DO UPDATE SET version = '3.4.5'`,
    )
  })

  afterAll(async () => {
    await prisma.$executeRawUnsafe(`DELETE FROM platform.workflow_core_runs WHERE htx_code = 'WR${run.slice(-8)}'`)
    await prisma.$executeRawUnsafe(`DELETE FROM platform.installed_apps WHERE id = 'wf-ledger-app'`)
    await prisma.$disconnect()
  })

  it('claim is exclusive under 10 concurrent callers', async () => {
    const k = keyOf()
    const results = await Promise.all(Array.from({ length: 10 }, () => store.claim(k, meta)))
    expect(results.filter((r) => r !== null)).toEqual([{ attempt: 1, effectsDone: 0 }])
    expect(await row(k)).toMatchObject({ status: 'running', attempts: 1, event_id: BigInt(7), app_id: 'wf-ledger-app', app_version: '3.4.5' })
  })

  it('an expired lease is taken over with attempt 2', async () => {
    const k = keyOf()
    await store.claim(k, meta)
    await store.markEffect(k, 1, 1)
    expect(await store.claim(k, meta)).toBeNull()
    await expireLease(k)
    expect(await store.claim(k, meta)).toEqual({ attempt: 2, effectsDone: 1 })
  })

  it('done, dead_letter and dismissed are never reclaimed', async () => {
    for (const status of ['done', 'dead_letter', 'dismissed']) {
      const k = keyOf()
      await store.claim(k, meta)
      await force(k, status)
      await expireLease(k)
      expect(await store.claim(k, meta)).toBeNull()
    }
  })

  it('skipped, limited and failed are taken again at once, and the reason and error are kept', async () => {
    const k = keyOf()
    await store.claim(k, meta)
    expect(await store.finish(k, 1, { status: 'skipped', reason: 'already_answered' })).toBe(true)
    expect(await row(k)).toMatchObject({ status: 'skipped', outcome_reason: 'already_answered' })
    expect(await store.claim(k, meta)).toEqual({ attempt: 2, effectsDone: 0 })
    expect(await store.finish(k, 2, { status: 'limited', reason: 'rate_limited' })).toBe(true)
    expect((await row(k)).next_attempt_at).not.toBeNull()
    expect(await store.claim(k, meta)).toEqual({ attempt: 3, effectsDone: 0 })
    expect(await store.fail(k, 3, 'P2002')).toBe('failed')
    expect(await row(k)).toMatchObject({ status: 'failed', error_code: 'P2002' })
    expect(await store.claim(k, meta)).toEqual({ attempt: 4, effectsDone: 0 })
    // A running row never shows the previous error or reason.
    expect(await row(k)).toMatchObject({ status: 'running', error_code: null, outcome_reason: null })
  })

  it('skips and limits do not add to failures', async () => {
    const k = keyOf()
    for (let i = 1; i <= 11; i++) {
      await store.claim(k, meta)
      await store.finish(k, i, i % 2 ? { status: 'skipped', reason: 'r' } : { status: 'limited', reason: 'rate_limited' })
    }
    expect(await row(k)).toMatchObject({ attempts: 11, failures: 0 })
    expect(await store.claim(k, meta)).toMatchObject({ attempt: 12 })
    expect(await store.fail(k, 12, 'Error')).toBe('failed')
    expect(await row(k)).toMatchObject({ status: 'failed', attempts: 12, failures: 1 })
  })

  it('a stale attempt cannot finish or mark an effect', async () => {
    const k = keyOf()
    await store.claim(k, meta)
    await expireLease(k)
    expect(await store.claim(k, meta)).toEqual({ attempt: 2, effectsDone: 0 })
    expect(await store.markEffect(k, 1, 1)).toBe(false)
    expect(await store.finish(k, 1, { status: 'done' })).toBe(false)
    expect(await store.fail(k, 1, 'Stale')).toBe('fenced')
    expect(await row(k)).toMatchObject({ status: 'running', attempts: 2, effects_done: 0, error_code: null })
    expect(await store.finish(k, 2, { status: 'done' })).toBe(true)
    expect(await store.finish(k, 2, { status: 'done' })).toBe(false) // an ended run is not running: nothing to finish twice
  })

  it('old rows without status columns read as done', async () => {
    const k = keyOf()
    // The statement of the build before the ledger: only the key columns.
    await prisma.$executeRaw`INSERT INTO platform.workflow_core_runs (op, htx_code, subject, day) VALUES (${k.op}, ${k.htxCode}, ${k.subject}, ${k.day}::date)`
    expect(await row(k)).toMatchObject({ status: 'done', attempts: 1, failures: 0, effects_done: 0 })
    expect(await store.claim(k, meta)).toBeNull()
    const marker = { op: consts.FEEDBACK_ASKED_OP, htxCode: k.htxCode, subject: `sess-${run}`, day: '2000-01-01' }
    expect(await store.claimMarker(marker)).toBe(true)
    expect(await store.claimMarker(marker)).toBe(false)
    expect(await store.wasAsked(k.htxCode, marker.subject)).toBe(true)
    await store.release(marker)
    expect(await store.wasAsked(k.htxCode, marker.subject)).toBe(false)
  })

  it('backoff and dead letter after 12 attempts', async () => {
    const k = keyOf()
    expect(consts.MAX_RUN_ATTEMPTS).toBe(12)
    for (let attempt = 1; attempt < consts.MAX_RUN_ATTEMPTS; attempt++) {
      expect(await store.claim(k, meta)).toMatchObject({ attempt })
      expect(await store.fail(k, attempt, 'Error')).toBe('failed')
      const r = await row(k)
      const waitSeconds = await prisma.$queryRaw<{ s: number }[]>`SELECT extract(epoch FROM next_attempt_at - finished_at)::float AS s FROM platform.workflow_core_runs WHERE htx_code = ${k.htxCode} AND subject = ${k.subject}`
      // 5 minutes doubling, capped at 2 hours.
      expect(Math.round(waitSeconds[0].s)).toBe(Math.min(7200, 300 * 2 ** (attempt - 1)))
      expect(r.status).toBe('failed')
    }
    expect(await store.claim(k, meta)).toMatchObject({ attempt: 12 })
    expect(await store.fail(k, 12, 'Error')).toBe('dead_letter')
    expect(await row(k)).toMatchObject({ status: 'dead_letter', attempts: 12, failures: 12, next_attempt_at: null })
    expect(await store.claim(k, meta)).toBeNull()
  })

  it('dueRuns returns failed and limited runs past next_attempt_at and running runs past the lease, and no dead letter or feedback marker', async () => {
    const make = async (status: string, extra = '') => {
      const k = keyOf()
      await store.claim(k, meta)
      await prisma.$executeRawUnsafe(`UPDATE platform.workflow_core_runs SET status = '${status}' ${extra} WHERE htx_code = '${k.htxCode}' AND subject = '${k.subject}'`)
      return k.subject
    }
    const past = ", next_attempt_at = now() - interval '1 minute', lease_until = NULL"
    const future = ", next_attempt_at = now() + interval '1 hour', lease_until = NULL"
    const failedDue = await make('failed', past)
    const limitedDue = await make('limited', past)
    const runningStale = await make('running', ", lease_until = now() - interval '1 second'")
    const failedLater = await make('failed', future)
    const runningLive = await make('running')
    const dead = await make('dead_letter', past)
    const dismissed = await make('dismissed', past)
    const done = await make('done', past)
    const k = keyOf()
    const marker = { op: consts.FEEDBACK_ASKED_OP, htxCode: k.htxCode, subject: `sess-due-${run}`, day: '2000-01-01' }
    await store.claimMarker(marker)
    await prisma.$executeRawUnsafe(`UPDATE platform.workflow_core_runs SET status = 'failed', next_attempt_at = now() - interval '1 minute' WHERE htx_code = '${k.htxCode}' AND subject = '${marker.subject}'`)
    // Another cooperative's due run is never listed.
    const other = { ...keyOf(), htxCode: `WX${run.slice(-8)}` }
    await store.claim(other, meta)
    await prisma.$executeRawUnsafe(`UPDATE platform.workflow_core_runs SET status = 'failed', next_attempt_at = now() - interval '1 minute' WHERE htx_code = '${other.htxCode}'`)

    const due = await store.dueRuns(k.htxCode, 50)
    expect(due.map((d) => d.subject).sort()).toEqual([failedDue, limitedDue, runningStale].sort())
    expect(due.every((d) => d.htxCode === k.htxCode && d.appId === 'wf-ledger-app' && d.eventId === 7 && d.day === '2000-01-01')).toBe(true)
    expect([failedLater, runningLive, dead, dismissed, done, marker.subject].some((x) => due.some((d) => d.subject === x))).toBe(false)
    expect(await store.dueRuns(k.htxCode, 2)).toHaveLength(2)
    expect(await store.dueRuns(k.htxCode, 1000)).toHaveLength(3) // only three are due
    await prisma.$executeRawUnsafe(`DELETE FROM platform.workflow_core_runs WHERE htx_code = '${other.htxCode}'`)
  })

  it('dueRuns never returns more than 50, whatever limit is asked', async () => {
    const htx = `WC${run.slice(-8)}`
    await prisma.$executeRawUnsafe(
      `INSERT INTO platform.workflow_core_runs (op, htx_code, subject, day, status, next_attempt_at)
       SELECT 'care.nudge_staff', '${htx}', 'event:cap-' || g, '2000-01-01', 'failed', now() - interval '1 minute' FROM generate_series(1, 51) g`,
    )
    try {
      expect(await store.dueRuns(htx, 1000)).toHaveLength(50)
      expect(await store.dueRuns(htx, 0)).toHaveLength(1) // a limit below 1 is read as 1
    } finally {
      await prisma.$executeRawUnsafe(`DELETE FROM platform.workflow_core_runs WHERE htx_code = '${htx}'`)
    }
  })

  it('the CHECKs refuse an unknown status, attempts below 1 and an error code over 120 characters', async () => {
    const k = keyOf()
    await store.claim(k, meta)
    await expect(prisma.$executeRawUnsafe(`UPDATE platform.workflow_core_runs SET status = 'weird' WHERE htx_code = '${k.htxCode}' AND subject = '${k.subject}'`)).rejects.toThrow()
    await expect(prisma.$executeRawUnsafe(`UPDATE platform.workflow_core_runs SET attempts = 0 WHERE htx_code = '${k.htxCode}' AND subject = '${k.subject}'`)).rejects.toThrow()
    await expect(store.fail(k, 1, 'x'.repeat(121))).rejects.toThrow()
  })
})
