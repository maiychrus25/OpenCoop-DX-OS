/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { RetryDueWorkflowRuns } from '@/application/workflow-core/RetryDueWorkflowRuns'
import { ForbiddenError } from '@/domain/errors'
import { logger } from '@/lib/logger'
import type { DueRun } from '@/domain/workflow-core/ops'

jest.mock('@/infrastructure/db/prisma.client', () => ({ prisma: {} }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), info: jest.fn(), warn: jest.fn() } }))

const manifest = { workflows: [{ name: 'd', ops: ['care.daily_digest', 'care.nudge_staff'] }] }
const digestRun: DueRun = { op: 'care.daily_digest', htxCode: 'TC', subject: 'digest', day: '2026-11-30', eventId: null, appId: 'tea-shop' }
const nudgeRun: DueRun = { op: 'care.nudge_staff', htxCode: 'TC', subject: 'event:41', day: '2000-01-01', eventId: 41, appId: 'tea-shop' }

function setup(due: DueRun[], opts: { manifest?: Record<string, unknown> | null; htx?: boolean } = {}) {
  const store = {
    dueRuns: jest.fn(async () => due),
    claim: jest.fn(async () => ({ attempt: 2, effectsDone: 0 })),
    finish: jest.fn(async () => true),
  }
  const service = { run: jest.fn(async (_op: string, ctx: { htxCode: string }) => ({ htxCode: ctx.htxCode, status: 'done' as const })) }
  const apps = {
    manifestOf: jest.fn(async () => (opts.manifest === undefined ? manifest : opts.manifest)),
    resolveHtx: jest.fn(async (_app: string, htxCode: string) => (opts.htx === false ? null : { htxCode, htxProfileId: 'htx-tc' })),
  }
  return { store, service, apps, useCase: new RetryDueWorkflowRuns({ store, service, apps }) }
}

describe('RetryDueWorkflowRuns', () => {
  it('a scheduled run is replayed with its own day', async () => {
    const t = setup([digestRun])
    expect(await t.useCase.execute('TC', 20)).toEqual({ picked: 1, results: [{ op: 'care.daily_digest', day: '2026-11-30', status: 'done' }] })
    expect(t.store.dueRuns).toHaveBeenCalledWith('TC', 20)
    expect(t.service.run).toHaveBeenCalledWith('care.daily_digest', expect.objectContaining({ appId: 'tea-shop', htxCode: 'TC', htxProfileId: 'htx-tc', manifest }), { eventId: null, subject: null, replayDay: '2026-11-30' })
  })

  it('an event run is replayed with its event id and no subject (the service checks the outbox row again)', async () => {
    const t = setup([nudgeRun])
    await t.useCase.execute('TC', 20)
    expect(t.service.run).toHaveBeenCalledWith('care.nudge_staff', expect.anything(), { eventId: 41, subject: null, replayDay: '2000-01-01' })
  })

  it.each([
    ['the app is not installed any more', { manifest: null }],
    ['the app is disabled for the cooperative', { htx: false }],
    ['the manifest no longer declares the op', { manifest: { workflows: [{ ops: ['care.demand_signals'] }] } }],
  ])('an app disabled since the failure ends the run as skipped (%s)', async (_name, opts) => {
    const t = setup([digestRun], opts)
    expect(await t.useCase.execute('TC', 20)).toEqual({ picked: 1, results: [{ op: 'care.daily_digest', day: '2026-11-30', status: 'skipped' }] })
    expect(t.service.run).not.toHaveBeenCalled()
    expect(t.store.claim).toHaveBeenCalledWith({ op: 'care.daily_digest', htxCode: 'TC', subject: 'digest', day: '2026-11-30' }, expect.anything())
    expect(t.store.finish).toHaveBeenCalledWith(expect.anything(), 2, { status: 'skipped', reason: 'app_not_enabled' })
  })

  it('a run that another worker took meanwhile is left alone', async () => {
    const t = setup([digestRun], { htx: false })
    t.store.claim.mockResolvedValueOnce(null as never)
    expect((await t.useCase.execute('TC', 20)).results[0].status).toBe('duplicate')
    expect(t.store.finish).not.toHaveBeenCalled()
  })

  it('an event the outbox can no longer vouch for ends the run as skipped instead of being picked for ever', async () => {
    const t = setup([nudgeRun])
    t.service.run.mockRejectedValueOnce(new ForbiddenError('EVENT_NOT_FOUND', 'EVENT_NOT_FOUND'))
    expect((await t.useCase.execute('TC', 20)).results[0].status).toBe('skipped')
    expect(t.store.finish).toHaveBeenCalledWith(expect.anything(), 2, { status: 'skipped', reason: 'event_not_found' })
  })

  it('one run that throws is reported as failed and the others still run', async () => {
    const t = setup([digestRun, nudgeRun])
    t.service.run.mockRejectedValueOnce(new Error('db down'))
    const out = await t.useCase.execute('TC', 20)
    expect(out.results.map((r) => r.status)).toEqual(['failed', 'done'])
  })

  it('an error on one due run does not stop the sweep', async () => {
    const t = setup([digestRun, nudgeRun])
    t.apps.manifestOf.mockRejectedValueOnce(Object.assign(new Error('customer 0912345678'), { name: 'DbError' }))
    const out = await t.useCase.execute('TC', 20)
    expect(out.results.map((r) => r.status)).toEqual(['failed', 'done'])
    expect(JSON.stringify((logger.error as jest.Mock).mock.calls)).not.toContain('0912345678')
    // Ending a run can fail too (the claim), and the next run still goes on.
    const u = setup([digestRun, nudgeRun], { htx: false })
    u.store.claim.mockRejectedValueOnce(new Error('db'))
    expect((await u.useCase.execute('TC', 20)).results.map((r) => r.status)).toEqual(['failed', 'skipped'])
  })

  it('nothing due picks nothing', async () => {
    const t = setup([])
    expect(await t.useCase.execute('TC', 20)).toEqual({ picked: 0, results: [] })
  })
})
