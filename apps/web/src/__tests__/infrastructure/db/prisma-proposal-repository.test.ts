/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { prisma } from '@/infrastructure/db/prisma.client'
import { PrismaProposalRepository } from '@/infrastructure/db/agent/PrismaProposalRepository'

// The events of these writes are covered by outbox-producers/proposal.test.ts.
jest.mock('@/infrastructure/db/outbox/emit-event', () => ({ emitEvent: jest.fn() }))
jest.mock('@/infrastructure/db/prisma.client', () => {
  const tx = {
    $executeRaw: jest.fn(),
    $queryRaw: jest.fn(),
  }
  return {
    prisma: {
      $queryRaw: jest.fn(),
      $executeRaw: jest.fn(),
      $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
      __tx: tx,
    },
  }
})

const mockPrisma = prisma as unknown as {
  $queryRaw: jest.Mock
  $executeRaw: jest.Mock
  $transaction: jest.Mock
  __tx: { $executeRaw: jest.Mock; $queryRaw: jest.Mock }
}

const sqlOf = (call: unknown[]) => (call[0] as TemplateStringsArray).join('?')

describe('PrismaProposalRepository', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  test('create uses ON CONFLICT DO NOTHING and records audit event', async () => {
    mockPrisma.__tx.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'prop-1' }])
    const repo = new PrismaProposalRepository()

    const res = await repo.create({
      htxCode: 'TC',
      runId: null,
      agent: 'journal-review',
      kind: 'journal.approve',
      payload: { entry_ids: ['e1'] },
      reasonVi: 'OK',
      evidence: { rows: [], sha256: 'abc' },
      confidence: 0.9,
      risk: 'medium',
      origin: 'agent',
      requestedBy: null,
      dedupeKey: 'k1',
      subjects: ['e1'],
      expiresAt: new Date('2026-11-27T00:00:00.000Z'),
    })

    expect(res).toEqual({ id: 'prop-1' })
    const insertSql = sqlOf(mockPrisma.__tx.$queryRaw.mock.calls[1])
    expect(insertSql).toContain('ON CONFLICT (htx_code, kind, dedupe_key)')
    expect(insertSql).toContain("WHERE status IN ('proposed', 'approved')")
    expect(insertSql).toContain('AND subject_ids && ')
    expect(sqlOf(mockPrisma.__tx.$executeRaw.mock.calls[0])).toContain("set_config('dxos.actor'")
    expect(sqlOf(mockPrisma.__tx.$executeRaw.mock.calls[1])).toContain('pg_advisory_xact_lock(hashtext(')
    expect(sqlOf(mockPrisma.__tx.$executeRaw.mock.calls[2])).toContain("audit.record_event('web', 'agent.proposal.created'")
  })

  test('create expires overdue proposals that cover the same subjects, with an audit event', async () => {
    mockPrisma.__tx.$queryRaw.mockResolvedValueOnce([{ id: 'old-1' }]).mockResolvedValueOnce([{ id: 'prop-2' }])
    const repo = new PrismaProposalRepository()

    await repo.create({
      htxCode: 'TC',
      runId: null,
      agent: 'journal-review',
      kind: 'journal.approve',
      payload: { entry_ids: ['e1'] },
      reasonVi: 'OK',
      evidence: { rows: [], sha256: 'abc' },
      confidence: null,
      risk: 'medium',
      origin: 'agent',
      requestedBy: null,
      dedupeKey: 'k1',
      subjects: ['e1'],
      expiresAt: new Date('2026-11-27T00:00:00.000Z'),
    })

    expect(sqlOf(mockPrisma.__tx.$queryRaw.mock.calls[0])).toContain("SET status = 'expired'")
    expect(sqlOf(mockPrisma.__tx.$queryRaw.mock.calls[0])).toContain("SET status = 'expired', execution_status = 'expired'")
    expect(sqlOf(mockPrisma.__tx.$executeRaw.mock.calls[2])).toContain("audit.record_event('web', 'agent.proposal.expired'")
  })

  test('list fails approvals stuck for ten minutes and leaves out overdue proposals', async () => {
    // failInterrupted, then settleBookkeepingPending (nothing to settle)
    mockPrisma.__tx.$queryRaw.mockResolvedValueOnce([{ id: 'stuck-1' }]).mockResolvedValueOnce([])
    mockPrisma.$queryRaw.mockResolvedValueOnce([])
    const repo = new PrismaProposalRepository()

    await expect(repo.list('TC', { statuses: ['proposed'], limit: 10 })).resolves.toEqual([])
    expect(sqlOf(mockPrisma.__tx.$queryRaw.mock.calls[0])).toContain("interval '10 minutes'")
    expect(sqlOf(mockPrisma.__tx.$executeRaw.mock.calls[1])).toContain("audit.record_event('web', 'agent.proposal.failed'")
    expect(sqlOf(mockPrisma.$queryRaw.mock.calls[0])).toContain("NOT (status = 'proposed' AND expires_at <= now())")
  })

  test('list can filter on a set of kinds in SQL', async () => {
    mockPrisma.__tx.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([])
    mockPrisma.$queryRaw.mockResolvedValueOnce([])
    await new PrismaProposalRepository().list('TC', { statuses: ['proposed'], kinds: ['app.ledger.settlement.issue'], limit: 100 })
    const fragments = (mockPrisma.$queryRaw.mock.calls[0] as unknown[]).slice(1) as { strings?: string[]; values?: unknown[] }[]
    const kinds = fragments.find((f) => f?.strings?.join('?').includes('kind = ANY('))
    expect(kinds?.values).toEqual([['app.ledger.settlement.issue']])
  })

  test('claim of a money proposal audits the full verdicts and the edited fields before and after', async () => {
    const row = { id: 'prop-1', htx_code: 'TC', agent: 'a', kind: 'app.ledger.settlement.issue', payload: { fee_vnd: 100, memo: 'same' }, evidence: { rows: [], sha256: 'abc' }, risk: 'low', status: 'approved', origin: 'agent', created_at: new Date(), expires_at: new Date() }
    mockPrisma.__tx.$queryRaw.mockResolvedValueOnce([row])
    const verdicts = [{ rule: 'money' as const, outcome: 'require_human' as const, reason_vi: 'Liên quan tiền, cần người duyệt.' }]
    await new PrismaProposalRepository().claim('TC', 'prop-1', {
      userId: 'u1', userName: 'Kế toán', role: 'accountant', channel: 'web', note: null, editedPayload: { fee_vnd: 200, memo: 'same' },
      policy: { rules: ['money'], digest: 'd', verdicts },
    })
    const details = JSON.parse((mockPrisma.__tx.$executeRaw.mock.calls[1] as unknown[])[2] as string)
    expect(details).toMatchObject({
      role: 'accountant', evidence_sha256: 'abc', policy: { digest: 'd', verdicts },
      edited: { fee_vnd: { before: 100, after: 200 } },
    })
    expect(Object.keys(details.edited)).toEqual(['fee_vnd'])
  })

  test('claim with an emergency record also audits money.emergency_self_approval; a normal claim does not', async () => {
    const row = { id: 'prop-1', htx_code: 'TC', agent: 'assistant', kind: 'ticket.void', payload: {}, evidence: { rows: [], sha256: 'abc' }, risk: 'high', status: 'approved', origin: 'user', created_at: new Date(), expires_at: new Date() }
    mockPrisma.__tx.$queryRaw.mockResolvedValueOnce([row])
    await new PrismaProposalRepository().claim('TC', 'prop-1', {
      userId: 'm1', userName: 'Trưởng', role: 'manager', channel: 'web', note: 'Tự duyệt khẩn cấp: mất điện, cần chi gấp', editedPayload: null,
      emergency: { requesterId: 'm1', subjectIds: ['t1'], amountVnd: '200000', limitVnd: '500000', reason: 'mất điện, cần chi gấp' },
    })
    const emergency = mockPrisma.__tx.$executeRaw.mock.calls.find((c) => sqlOf(c as unknown[]).includes('money.emergency_self_approval')) as unknown[]
    expect(JSON.parse(emergency[2] as string)).toEqual({
      actor: 'user:m1', requester_id: 'm1', approver_id: 'm1', kind: 'ticket.void', subject_ids: ['t1'], amount_vnd: '200000', limit_vnd: '500000', reason: 'mất điện, cần chi gấp', channel: 'web',
      // the switches as the process has them now: names and non-secret values (none are set in this test)
      switches: { two_person_money: false, emergency_self_approval: false, emergency_max_vnd: null, demo_realm: false, demo_self_approval: false },
    })
    jest.clearAllMocks()
    mockPrisma.__tx.$queryRaw.mockResolvedValueOnce([row])
    await new PrismaProposalRepository().claim('TC', 'prop-1', { userId: 'm2', userName: 'B', role: 'manager', channel: 'web', note: null, editedPayload: null })
    expect(mockPrisma.__tx.$executeRaw.mock.calls.some((c) => sqlOf(c as unknown[]).includes('money.emergency_self_approval'))).toBe(false)
  })

  test('claim with a demo record audits money.demo_self_approval as demo and synthetic, with the switches; no emergency event', async () => {
    const row = { id: 'prop-1', htx_code: 'TC', agent: 'assistant', kind: 'ticket.void', payload: {}, evidence: { rows: [], sha256: 'abc' }, risk: 'high', status: 'approved', origin: 'user', created_at: new Date(), expires_at: new Date() }
    mockPrisma.__tx.$queryRaw.mockResolvedValueOnce([row])
    const keys = ['DXOS_TWO_PERSON_MONEY', 'DXOS_DEMO_REALM', 'DXOS_DEMO_SELF_APPROVAL']
    for (const k of keys) process.env[k] = '1'
    try {
      await new PrismaProposalRepository().claim('TC', 'prop-1', {
        userId: 'm1', userName: 'Trưởng', role: 'manager', channel: 'web', note: 'Tự duyệt (bản demo): thử luồng chi tiền', editedPayload: null,
        demo: { requesterId: 'm1', subjectIds: ['t1'], amountVnd: '200000', reason: 'thử luồng chi tiền' },
      })
    } finally {
      for (const k of keys) delete process.env[k]
    }
    const demo = mockPrisma.__tx.$executeRaw.mock.calls.find((c) => sqlOf(c as unknown[]).includes('money.demo_self_approval')) as unknown[]
    expect(JSON.parse(demo[2] as string)).toEqual({
      actor: 'user:m1', requester_id: 'm1', approver_id: 'm1', kind: 'ticket.void', subject_ids: ['t1'], amount_vnd: '200000', reason: 'thử luồng chi tiền', channel: 'web',
      demo: true, data_status: 'synthetic',
      switches: { two_person_money: true, emergency_self_approval: false, emergency_max_vnd: null, demo_realm: true, demo_self_approval: true },
    })
    expect(mockPrisma.__tx.$executeRaw.mock.calls.some((c) => sqlOf(c as unknown[]).includes('money.emergency_self_approval'))).toBe(false)
  })

  test('claim guards on status=proposed, sets actor and records approved audit event', async () => {
    mockPrisma.__tx.$queryRaw.mockResolvedValueOnce([
      {
        id: 'prop-1',
        htx_code: 'TC',
        run_id: null,
        agent: 'journal-review',
        kind: 'journal.approve',
        payload: { entry_ids: ['e1'] },
        reason_vi: 'OK',
        evidence: { rows: [], sha256: 'abc' },
        confidence: 0.9,
        risk: 'medium',
        status: 'approved',
        origin: 'agent',
        requested_by: null,
        dedupe_key: 'k1',
        created_at: new Date(),
        expires_at: new Date(),
        decided_by: 'u1',
        decided_by_name: 'Trưởng HTX',
        decided_at: new Date(),
        decision_channel: 'web',
        decision_note: null,
        edited_payload: null,
        executed_at: null,
        result: null,
      },
    ])

    const repo = new PrismaProposalRepository()
    const claimed = await repo.claim('TC', 'prop-1', {
      userId: 'u1',
      userName: 'Trưởng HTX',
      role: 'manager',
      channel: 'web',
      note: null,
      editedPayload: null,
    })

    expect(claimed?.status).toBe('approved')
    const updateSql = sqlOf(mockPrisma.__tx.$queryRaw.mock.calls[0])
    expect(updateSql).toContain("status = 'proposed'")
    expect(updateSql).toContain('expires_at > now()')
    expect(sqlOf(mockPrisma.__tx.$executeRaw.mock.calls[0])).toContain("set_config('dxos.actor'")
    expect(sqlOf(mockPrisma.__tx.$executeRaw.mock.calls[1])).toContain("audit.record_event('web', 'agent.proposal.approved'")
  })

  test('markExecuted records agent, kind and subjects with the approver as actor', async () => {
    mockPrisma.__tx.$queryRaw.mockResolvedValueOnce([{ correlation_id: 'corr-1' }])
    const repo = new PrismaProposalRepository()

    await repo.markExecuted('TC', 'prop-1', { approved_count: 1 }, {
      actorId: 'u1',
      agent: 'journal-review',
      kind: 'journal.approve',
      subjectIds: ['e1'],
    })

    // The second $executeRaw statement is the audit call: values are the event, the proposal id and the JSON details.
    const details = JSON.parse((mockPrisma.__tx.$executeRaw.mock.calls[1] as unknown[])[3] as string)
    expect(details).toMatchObject({ actor: 'user:u1', agent: 'journal-review', kind: 'journal.approve', subject_ids: ['e1'], correlation_id: 'corr-1' })
  })

  test.each([['markExecuted'], ['markFailed']] as const)('%s of a demo self-approval says demo and synthetic; an ordinary one says nothing of the kind', async (method) => {
    // Once per call: clearAllMocks does not reset an implementation, so a plain mockResolvedValue would leak into later tests.
    const updated = () => mockPrisma.__tx.$queryRaw.mockResolvedValueOnce([{ correlation_id: 'corr-1' }])
    updated()
    const repo = new PrismaProposalRepository()
    const call = (meta: object) => (method === 'markExecuted' ? repo.markExecuted('TC', 'prop-1', { done: true }, meta) : repo.markFailed('TC', 'prop-1', 'lỗi', meta, 'execution_domain_error'))
    const detailsOf = () => JSON.parse((mockPrisma.__tx.$executeRaw.mock.calls.at(-1) as unknown[]).at(-1) as string) // the audit call is the last statement
    await call({ actorId: 'm1', kind: 'ledger.adjust', subjectIds: ['h1'], demo: true })
    expect(detailsOf()).toMatchObject({ demo: true, data_status: 'synthetic', kind: 'ledger.adjust' })
    jest.clearAllMocks()
    updated()
    await call({ actorId: 'm1', kind: 'ledger.adjust', subjectIds: ['h1'] })
    expect(detailsOf()).not.toHaveProperty('demo')
    expect(detailsOf()).not.toHaveProperty('data_status')
  })

  test('an interrupted proposal of a demo self-approval is failed with the demo marker; an ordinary one without', async () => {
    mockPrisma.$queryRaw.mockResolvedValueOnce([])
    mockPrisma.__tx.$queryRaw.mockResolvedValueOnce([
      { id: 'p-demo', agent: 'assistant', kind: 'ledger.adjust', subject_ids: ['h1'], demo: true },
      { id: 'p-plain', agent: 'assistant', kind: 'ledger.adjust', subject_ids: ['h2'], demo: false },
    ]).mockResolvedValueOnce([])
    await new PrismaProposalRepository().list('TC', { statuses: ['failed'] } as never)
    const sql = (mockPrisma.__tx.$queryRaw.mock.calls[0] as unknown[])[0] as string[]
    expect(sql.join('?')).toContain("e.table_name IS NULL AND e.row_id = agent_proposals.id::text AND e.op = 'money.demo_self_approval'") // looked up in the same statement as the update
    const events = mockPrisma.__tx.$executeRaw.mock.calls
      .filter((c) => sqlOf(c as unknown[]).includes('agent.proposal.failed'))
      .map((c) => ({ id: (c as unknown[])[1], details: JSON.parse((c as unknown[])[2] as string) }))
    expect(events).toHaveLength(2)
    expect(events[0]).toMatchObject({ id: 'p-demo', details: { error: 'interrupted', demo: true, data_status: 'synthetic' } })
    expect(events[1].details).not.toHaveProperty('demo')
    expect(events[1].details).not.toHaveProperty('data_status')
  })

  test('markExecuted moves a task waiting for the staff app to sent_to_staff_app, not executed', async () => {
    const repo = new PrismaProposalRepository()

    mockPrisma.__tx.$queryRaw.mockResolvedValueOnce([{ correlation_id: 'corr-1' }])
    await repo.markExecuted('TC', 'prop-1', { state: 'waiting_for_staff_app' }, { actorId: 'u1', kind: 'staff.task.create' })

    const update = mockPrisma.__tx.$queryRaw.mock.calls[0] as unknown[]
    expect(sqlOf(update)).toContain('SET status = ?::text')
    expect(update.slice(1)).toContain('sent_to_staff_app')
    expect(update.slice(1)).not.toContain('executed')
    expect(mockPrisma.__tx.$executeRaw.mock.calls[1]).toContain('agent.proposal.sent_to_staff_app')
  })

  test('markExecuted still marks every other result executed', async () => {
    mockPrisma.__tx.$queryRaw.mockResolvedValueOnce([{ correlation_id: 'corr-1' }])
    await new PrismaProposalRepository().markExecuted('TC', 'prop-1', { approved_count: 1 })

    const update = mockPrisma.__tx.$queryRaw.mock.calls[0] as unknown[]
    expect(update.slice(1)).toContain('executed')
    expect(mockPrisma.__tx.$executeRaw.mock.calls[1]).toContain('agent.proposal.executed')
  })

  test('markExecuted and markFailed of a row another cooperative owns, or one no longer approved, change nothing and write no audit event', async () => {
    const repo = new PrismaProposalRepository()
    mockPrisma.__tx.$queryRaw.mockResolvedValueOnce([])
    expect(await repo.markExecuted('LB', 'prop-1', { ok: 1 }, { actorId: 'u1' })).toBe(false)
    mockPrisma.__tx.$queryRaw.mockResolvedValueOnce([])
    expect(await repo.markFailed('LB', 'prop-1', 'x', { actorId: 'u1' }, 'execution_domain_error')).toBe(false)
    const updates = mockPrisma.__tx.$queryRaw.mock.calls as unknown[][]
    for (const update of updates) {
      expect(sqlOf(update)).toContain('htx_code = ?')
      expect(sqlOf(update)).toContain("status = 'approved'")
      expect(update).toContain('LB')
    }
    // Only the set_config statement ran: no audit.record_event.
    expect(mockPrisma.__tx.$executeRaw.mock.calls.filter((c) => sqlOf(c as unknown[]).includes('record_event'))).toHaveLength(0)
  })

  test('markExecuted writes the execution status, markFailed the status and the category', async () => {
    const repo = new PrismaProposalRepository()
    mockPrisma.__tx.$queryRaw.mockResolvedValueOnce([{ correlation_id: 'corr-1' }])
    await repo.markExecuted('TC', 'prop-1', { ok: 1 })
    expect(sqlOf(mockPrisma.__tx.$queryRaw.mock.calls[0] as unknown[])).toContain("execution_status = 'executed_ok'")
    jest.clearAllMocks()
    mockPrisma.__tx.$queryRaw.mockResolvedValueOnce([{ correlation_id: 'corr-1' }])
    await repo.markFailed('TC', 'prop-1', 'x', undefined, 'bookkeeping_or_infra_error')
    const update = mockPrisma.__tx.$queryRaw.mock.calls[0] as unknown[]
    expect(sqlOf(update)).toContain("execution_status = 'exec_failed'")
    expect(update.slice(1)).toContain('bookkeeping_or_infra_error')
  })

  test('markBookkeepingPending is one update scoped to the cooperative and to an approved row, with no audit event', async () => {
    mockPrisma.__tx.$queryRaw.mockResolvedValueOnce([{ id: 'prop-1' }])
    expect(await new PrismaProposalRepository().markBookkeepingPending('TC', 'prop-1', { ok: 1 })).toBe(true)
    const update = mockPrisma.__tx.$queryRaw.mock.calls[0] as unknown[]
    expect(sqlOf(update)).toContain("execution_status = 'bookkeeping_pending'")
    expect(sqlOf(update)).toContain('htx_code = ?')
    expect(sqlOf(update)).toContain("status = 'approved'")
    expect(update).toContain('TC')
    // In a transaction that first sets the application actor (the row audit then names it), and no audit event of its own.
    expect(sqlOf(mockPrisma.__tx.$executeRaw.mock.calls[0] as unknown[])).toContain("set_config('dxos.actor', 'system:web', true)")
    expect(mockPrisma.__tx.$executeRaw.mock.calls.filter((c) => sqlOf(c as unknown[]).includes('record_event'))).toHaveLength(0)
    expect(mockPrisma.$executeRaw).not.toHaveBeenCalled()
  })

  test('list keeps bookkeeping_pending rows out of failInterrupted and settles them in a guarded update', async () => {
    mockPrisma.$queryRaw.mockResolvedValueOnce([])
    mockPrisma.__tx.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([
      { id: 'p-1', agent: 'assistant', kind: 'ledger.adjust', subject_ids: ['h1'], correlation_id: 'corr-1', status: 'executed', demo: false },
    ])
    await new PrismaProposalRepository().list('TC', { statuses: ['executed'] } as never)
    const [interrupt, settle] = mockPrisma.__tx.$queryRaw.mock.calls as unknown[][]
    expect(sqlOf(interrupt)).toContain("execution_status IS DISTINCT FROM 'bookkeeping_pending'")
    expect(sqlOf(interrupt)).toContain("error_category = 'bookkeeping_or_infra_error'")
    expect(sqlOf(settle)).toContain("execution_status = 'bookkeeping_pending'")
    expect(sqlOf(settle)).toContain('htx_code = ?')
    expect(sqlOf(settle)).toContain("jsonb_typeof(result) = 'object'")
    const events = mockPrisma.__tx.$executeRaw.mock.calls.filter((c) => sqlOf(c as unknown[]).includes('record_event')) as unknown[][]
    expect(events).toHaveLength(1)
    expect(events[0]).toContain('agent.proposal.executed')
    expect(JSON.parse(events[0].at(-1) as string)).toEqual({ actor: 'system:web', agent: 'assistant', kind: 'ledger.adjust', subject_ids: ['h1'], correlation_id: 'corr-1', bookkeeping_recovered: true })
  })

  test('countOpen counts only proposals still awaiting a decision', async () => {
    mockPrisma.$queryRaw.mockResolvedValueOnce([{ count: 3 }])
    const repo = new PrismaProposalRepository()

    await expect(repo.countOpen('TC')).resolves.toBe(3)
    const sql = sqlOf(mockPrisma.$queryRaw.mock.calls[0])
    expect(sql).toContain("status = 'proposed' AND expires_at > now()")
  })
})
