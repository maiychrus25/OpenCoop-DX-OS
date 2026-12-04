/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with every migration applied, and only when WORKFLOW_RUNS_TEST_DATABASE_URL is set:
//   WORKFLOW_RUNS_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/workflow-runs-api-postgres.integration.test.ts
// It never runs in the normal suite, which has no database. Its audit and outbox rows are append-only, so a run leaves them behind.

export {}

const url = process.env.WORKFLOW_RUNS_TEST_DATABASE_URL
// The suite writes rows: it runs only against a database on this machine.
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('WORKFLOW_RUNS_TEST_DATABASE_URL must point at 127.0.0.1 or localhost: this suite writes rows')
}
const maybe = url ? describe : describe.skip

maybe('the workflow run read and triage store on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let store: import('@/infrastructure/db/workflow-core/PostgresWorkflowRunStore').PostgresWorkflowRunStore
  let runs: import('@/infrastructure/db/workflow-core/PostgresWorkflowCoreStore').PostgresWorkflowCoreStore

  const run = String(Date.now())
  const HTX = `WA${run.slice(-8)}`
  const OTHER = `WB${run.slice(-8)}`
  let n = 0
  const insert = async (o: { htx?: string; op?: string; status?: string; extra?: Record<string, string>; createdAt?: string; eventId?: number | null } = {}) => {
    const subject = `event:api-${run}-${++n}`
    const created = o.createdAt ? `'${o.createdAt}'::timestamptz` : 'now()'
    await prisma.$executeRawUnsafe(
      `INSERT INTO platform.workflow_core_runs (op, htx_code, subject, day, status, created_at, event_id, app_id, app_version)
       VALUES ('${o.op ?? 'care.nudge_staff'}', '${o.htx ?? HTX}', '${subject}', '2000-01-01', '${o.status ?? 'dead_letter'}', ${created}, ${o.eventId ?? 'NULL'}, 'wf-api-app', '1.0.0')`,
    )
    const rows = await prisma.$queryRaw<{ id: string }[]>`SELECT id::text AS id FROM platform.workflow_core_runs WHERE htx_code = ${o.htx ?? HTX} AND subject = ${subject}`
    return { id: rows[0].id, subject, htx: o.htx ?? HTX }
  }
  const row = async (id: string) => (await prisma.$queryRaw<Record<string, unknown>[]>`SELECT status, failures, attempts, next_attempt_at, finished_at FROM platform.workflow_core_runs WHERE id = ${id}::uuid`)[0]
  const audits = (id: string) => prisma.$queryRaw<{ new_data: Record<string, unknown> }[]>`SELECT new_data FROM audit.events WHERE row_id = ${id} AND op = 'workflow.run.triaged'`

  beforeAll(async () => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    const { PostgresWorkflowRunStore } = require('@/infrastructure/db/workflow-core/PostgresWorkflowRunStore')
    const { PostgresWorkflowCoreStore } = require('@/infrastructure/db/workflow-core/PostgresWorkflowCoreStore')
    store = new PostgresWorkflowRunStore()
    runs = new PostgresWorkflowCoreStore()
    await prisma.$executeRawUnsafe(`INSERT INTO platform.installed_apps (id, name, version, menu, manifest) VALUES ('wf-api-app', 'Api', '1.0.0', '[]', '{}') ON CONFLICT (id) DO NOTHING`)
  })

  afterAll(async () => {
    await prisma.$executeRawUnsafe(`DELETE FROM platform.workflow_core_runs WHERE htx_code IN ('${HTX}', '${OTHER}')`)
    await prisma.$executeRawUnsafe(`DELETE FROM core.outbox_failures WHERE consumer = 'wfapi-${run}'`)
    await prisma.$executeRawUnsafe(`DELETE FROM core.outbox_subscriptions WHERE name = 'wfapi-${run}'`)
    await prisma.$executeRawUnsafe(`DELETE FROM platform.installed_apps WHERE id = 'wf-api-app'`)
    await prisma.$disconnect()
  })

  it('lists newest first and pages stably when runs share a created_at (the primary key breaks the tie)', async () => {
    const same = '2026-12-01 10:00:00.123456+00'
    for (let i = 0; i < 5; i++) await insert({ createdAt: same })
    const newest = await insert({ createdAt: '2026-12-02 10:00:00+00' })
    const oldest = await insert({ createdAt: '2026-11-30 10:00:00.000001+00' })
    const seen: string[] = []
    let after: Awaited<ReturnType<typeof store.list>>['next'] = null
    for (let pages = 0; pages < 10; pages++) {
      const page: Awaited<ReturnType<typeof store.list>> = await store.list(HTX, { limit: 2, after: after ?? undefined })
      seen.push(...page.items.map((r) => r.id as string))
      after = page.next
      if (after === null) break
    }
    expect(seen).toHaveLength(7)
    expect(new Set(seen).size).toBe(7) // no run repeated, none lost
    expect(seen[0]).toBe(newest.id)
    expect(seen[6]).toBe(oldest.id)
  })

  it('never lists a marker, another cooperative, or filters wrongly; an old row without an id is listed with id null', async () => {
    const mine = await insert({ status: 'failed' })
    await insert({ htx: OTHER, status: 'failed' })
    await runs.claimMarker({ op: 'care.feedback_asked', htxCode: HTX, subject: `sess-${run}`, day: '2000-01-01' })
    await prisma.$executeRawUnsafe(`INSERT INTO platform.workflow_core_runs (op, htx_code, subject, day, created_at) VALUES ('care.daily_digest', '${HTX}', 'digest', '2020-01-01', '2020-01-01 00:00:00+00')`)
    await prisma.$executeRawUnsafe(`UPDATE platform.workflow_core_runs SET id = NULL WHERE htx_code = '${HTX}' AND subject = 'digest'`)
    const all = (await store.list(HTX, { limit: 500 })).items
    expect(all.some((r) => r.op === 'care.feedback_asked')).toBe(false)
    expect(all.every((r) => r.appId === 'wf-api-app' || r.id === null)).toBe(true)
    expect(all.find((r) => r.op === 'care.daily_digest')).toMatchObject({ id: null, status: 'done', correlationId: 'schedule:care.daily_digest:2020-01-01' })
    expect((await store.list(HTX, { status: 'failed', limit: 500 })).items.map((r) => r.id)).toContain(mine.id)
    expect((await store.list(HTX, { op: 'care.daily_digest', limit: 500 })).items).toHaveLength(1)
  })

  it('two managers triaging at once: one write, one audit event, the rest RUN_NOT_TRIAGEABLE', async () => {
    const r = await insert({ status: 'dead_letter' })
    const outcomes = await Promise.all(Array.from({ length: 10 }, (_, i) => store.triage(HTX, r.id, `mgr-${i}`, 'dismiss', 'not_needed')))
    expect(outcomes.filter((o) => o.outcome === 'triaged')).toHaveLength(1)
    expect(outcomes.filter((o) => o.outcome === 'not_triageable')).toHaveLength(9)
    expect(await row(r.id)).toMatchObject({ status: 'dismissed', next_attempt_at: null })
    expect(await audits(r.id)).toHaveLength(1)
  })

  it('the audit event holds the run id, op, action, reason code, status before and actor, and nothing else', async () => {
    const r = await insert({ status: 'failed' })
    expect(await store.triage(HTX, r.id, 'mgr-1', 'dismiss', 'duplicate')).toEqual({ outcome: 'triaged', statusBefore: 'failed', op: 'care.nudge_staff' })
    const [event] = await audits(r.id)
    expect(Object.keys(event.new_data).sort()).toEqual(['action', 'actor', 'op', 'reason_code', 'run_id', 'status_before'])
    expect(event.new_data).toEqual({ run_id: r.id, op: 'care.nudge_staff', action: 'dismiss', reason_code: 'duplicate', status_before: 'failed', actor: 'mgr-1' })
  })

  it('retry gives a dead letter exactly one more attempt: failures stays, the next failure dead-letters again', async () => {
    const r = await insert({ status: 'running' })
    await prisma.$executeRawUnsafe(`UPDATE platform.workflow_core_runs SET status = 'dead_letter', failures = 12, attempts = 12 WHERE id = '${r.id}'`)
    expect(await store.triage(HTX, r.id, 'mgr-1', 'retry', 'fixed_upstream')).toMatchObject({ outcome: 'triaged', statusBefore: 'dead_letter' })
    expect(await row(r.id)).toMatchObject({ status: 'failed', failures: 12 })
    const key = { op: 'care.nudge_staff', htxCode: HTX, subject: r.subject, day: '2000-01-01' }
    const claim = await runs.claim(key, { eventId: null, appId: 'wf-api-app' })
    expect(claim).toMatchObject({ attempt: 13 })
    expect(await runs.fail(key, 13, 'Error')).toBe('dead_letter')
    expect(await row(r.id)).toMatchObject({ status: 'dead_letter', failures: 13 })
  })

  it('only a dead letter can be retried, and only a dead letter or a failed run dismissed; nothing else changes', async () => {
    for (const status of ['done', 'running', 'limited', 'skipped', 'dismissed']) {
      const r = await insert({ status })
      expect((await store.triage(HTX, r.id, 'mgr-1', 'dismiss', 'other')).outcome).toBe('not_triageable')
      expect((await store.triage(HTX, r.id, 'mgr-1', 'retry', 'other')).outcome).toBe('not_triageable')
      expect((await row(r.id)).status).toBe(status)
      expect(await audits(r.id)).toHaveLength(0)
    }
    const failed = await insert({ status: 'failed' })
    expect((await store.triage(HTX, failed.id, 'mgr-1', 'retry', 'other')).outcome).toBe('not_triageable') // a failed run is already due again
  })

  it('a run of another cooperative, an id that does not exist and a marker are not_found alike, and nothing changes', async () => {
    const foreign = await insert({ htx: OTHER, status: 'dead_letter' })
    expect((await store.triage(HTX, foreign.id, 'mgr-1', 'dismiss', 'other')).outcome).toBe('not_found')
    expect((await store.triage(HTX, '99999999-9999-4999-8999-999999999999', 'mgr-1', 'dismiss', 'other')).outcome).toBe('not_found')
    const marker = await insert({ op: 'care.feedback_asked', status: 'dead_letter' })
    expect((await store.triage(HTX, marker.id, 'mgr-1', 'dismiss', 'other')).outcome).toBe('not_found')
    expect((await row(foreign.id)).status).toBe('dead_letter')
    expect((await row(marker.id)).status).toBe('dead_letter')
  })

  it('trace follows an event through deliveries and runs, never returns an error text, and is 404 for another cooperative', async () => {
    const topic = 'chat.session.idle'
    await prisma.$executeRaw`SELECT core.emit_event(${topic}, ${HTX}, 'subj', '{}'::jsonb)`
    const eventId = Number((await prisma.$queryRaw<{ id: bigint }[]>`SELECT max(id) AS id FROM core.outbox WHERE htx_code = ${HTX} AND topic = ${topic}`)[0].id)
    await insert({ eventId, status: 'failed' })
    // A run written before the ledger has no event_id; its event:<n> subject still joins it to the event.
    await prisma.$executeRawUnsafe(`INSERT INTO platform.workflow_core_runs (op, htx_code, subject, day) VALUES ('care.nudge_staff', '${HTX}', 'event:${eventId}', '2000-01-01')`)
    await prisma.$executeRawUnsafe(`UPDATE platform.workflow_core_runs SET id = NULL WHERE htx_code = '${HTX}' AND subject = 'event:${eventId}'`)
    await prisma.$executeRawUnsafe(`INSERT INTO core.outbox_subscriptions (name, topic_pattern, target_url) VALUES ('wfapi-${run}', 'chat.session.*', 'http://n8n/x')`)
    await prisma.$executeRawUnsafe(`INSERT INTO core.outbox_failures (consumer, outbox_id, attempts, error_class, status_code, last_error) VALUES ('wfapi-${run}', ${eventId}, 12, 'transient', 502, 'SECRET-TEXT 0912345678')`)
    const traced = await store.trace(HTX, { kind: 'outbox', eventId })
    expect(traced?.trigger).toMatchObject({ eventId, topic })
    expect(traced?.runs).toHaveLength(2)
    expect(traced?.runs.every((r) => r.correlationId === `outbox:${eventId}`)).toBe(true)
    expect(traced?.deliveries.find((d) => d.consumer === `wfapi-${run}`)?.failed).toMatchObject({ attempts: 12, errorClass: 'transient', statusCode: 502 })
    expect(JSON.stringify(traced)).not.toMatch(/SECRET-TEXT|0912345678/)
    expect(await store.trace(OTHER, { kind: 'outbox', eventId })).toBeNull()
    expect(await store.trace(HTX, { kind: 'outbox', eventId: eventId + 100000 })).toBeNull()
    // The scheduled run this test traces is its own row, not one an earlier test happened to leave.
    await prisma.$executeRawUnsafe(`INSERT INTO platform.workflow_core_runs (op, htx_code, subject, day, app_id) VALUES ('care.daily_digest', '${HTX}', 'digest', '2020-02-02', 'wf-api-app')`)
    expect(await store.trace(HTX, { kind: 'schedule', op: 'care.daily_digest', day: '2020-02-02' })).toMatchObject({ trigger: null, deliveries: [] })
    await prisma.$executeRawUnsafe(`INSERT INTO platform.workflow_core_runs (op, htx_code, subject, day) VALUES ('care.daily_digest', '${HTX}', 'old-digest', '2020-03-03')`)
    expect(await store.trace(HTX, { kind: 'row', op: 'care.daily_digest', day: '2020-03-03', subject: 'old-digest' })).toMatchObject({ runs: [{ correlationId: 'run:care.daily_digest:2020-03-03:old-digest' }] }) // the old scheduled row traces to itself only
    expect(await store.trace(OTHER, { kind: 'row', op: 'care.daily_digest', day: '2020-03-03', subject: 'old-digest' })).toBeNull()
    expect(await store.trace(HTX, { kind: 'row', op: 'care.nudge_staff', day: '2000-01-01', subject: `event:${eventId}` })).toMatchObject({ runs: [expect.anything()] })
  })

  it('metrics counts the last 24 hours from the ledger only, and reports the oldest due run', async () => {
    // A cooperative of its own: no other test of this suite has written a row for it.
    const METRICS_HTX = `WM${run.slice(-8)}`
    const empty = await store.metrics(`WZ${run.slice(-8)}`)
    expect(Object.values(empty.counts).reduce((a, b) => a + b, 0)).toBe(0)
    expect(empty.oldestDueAgeSeconds).toBeNull()
    const due = await insert({ htx: METRICS_HTX, status: 'failed' })
    await prisma.$executeRawUnsafe(`UPDATE platform.workflow_core_runs SET next_attempt_at = now() - interval '2 minutes' WHERE id = '${due.id}'`)
    await insert({ htx: METRICS_HTX, status: 'done' })
    const old = await insert({ htx: METRICS_HTX, status: 'dead_letter', createdAt: '2020-01-01 00:00:00+00' })
    await prisma.$executeRawUnsafe(`UPDATE platform.workflow_core_runs SET updated_at = '2020-01-01 00:00:00+00' WHERE id = '${old.id}'`)
    await runs.claimMarker({ op: 'care.feedback_asked', htxCode: METRICS_HTX, subject: `sess-m-${run}`, day: '2000-01-01' })
    const m = await store.metrics(METRICS_HTX)
    expect(m.counts).toMatchObject({ failed: 1, done: 1, dead_letter: 0 }) // the old dead letter is outside the window; the marker is not a run
    expect(m.oldestDueAgeSeconds).toBeGreaterThanOrEqual(119)
    await prisma.$executeRawUnsafe(`DELETE FROM platform.workflow_core_runs WHERE htx_code = '${METRICS_HTX}'`)
  })
})
