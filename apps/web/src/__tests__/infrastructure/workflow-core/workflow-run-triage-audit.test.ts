/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { PostgresWorkflowRunStore } from '@/infrastructure/db/workflow-core/PostgresWorkflowRunStore'

// The statements of one triage transaction, in order, as the store sends them.
const sent: { sql: string; values: unknown[] }[] = []
let found: { op: string; status: string }[] = []
let updated = 1
const tx = {
  $executeRaw: jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const sql = strings.join('?')
    sent.push({ sql, values })
    return sql.includes('UPDATE platform.workflow_core_runs') ? updated : 1
  }),
  $queryRaw: jest.fn(async () => found),
}
jest.mock('@/infrastructure/db/prisma.client', () => ({ prisma: { $transaction: (fn: (t: unknown) => unknown) => fn(tx) } }))

const ID = '11111111-1111-4111-8111-111111111111'
const audits = () => sent.filter((s) => s.sql.includes('audit.record_event'))

beforeEach(() => {
  sent.length = 0
  updated = 1
  found = [{ op: 'care.nudge_staff', status: 'dead_letter' }]
})

describe('the audit event of a triage', () => {
  test('dismiss writes one audit event', async () => {
    expect(await new PostgresWorkflowRunStore().triage('TC', ID, 'mgr-1', 'dismiss', 'not_needed')).toEqual({ outcome: 'triaged', statusBefore: 'dead_letter', op: 'care.nudge_staff' })
    expect(audits()).toHaveLength(1)
    const payload = JSON.parse(audits()[0].values.find((v) => typeof v === 'string' && v.startsWith('{')) as string)
    expect(Object.keys(payload).sort()).toEqual(['action', 'actor', 'op', 'reason_code', 'run_id', 'status_before'])
    expect(payload).toEqual({ run_id: ID, op: 'care.nudge_staff', action: 'dismiss', reason_code: 'not_needed', status_before: 'dead_letter', actor: 'mgr-1' })
    // The guarded UPDATE comes before the audit event, and is the only write to the run.
    const updates = sent.filter((s) => s.sql.includes('UPDATE platform.workflow_core_runs'))
    expect(updates).toHaveLength(1)
    expect(sent.indexOf(updates[0])).toBeLessThan(sent.indexOf(audits()[0]))
  })

  test('a triage that changes nothing (the run moved on) writes no audit event', async () => {
    updated = 0
    expect((await new PostgresWorkflowRunStore().triage('TC', ID, 'mgr-1', 'dismiss', 'other')).outcome).toBe('not_triageable')
    expect(audits()).toHaveLength(0)
  })

  test('an unknown run writes nothing', async () => {
    found = []
    expect((await new PostgresWorkflowRunStore().triage('TC', ID, 'mgr-1', 'dismiss', 'other')).outcome).toBe('not_found')
    expect(sent.filter((s) => s.sql.includes('UPDATE') || s.sql.includes('audit.record_event'))).toHaveLength(0)
  })
})
