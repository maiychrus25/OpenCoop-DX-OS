/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with every migration applied, and only when ACTION_HUB_TEST_DATABASE_URL is set
// (scripts/db-integration.sh sets it):
//   ACTION_HUB_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/action-hub-postgres.integration.test.ts
// It never runs in the normal suite, which has no database. Each test uses its own cooperative code, so rows of other tests do not matter.

export {}

const url = process.env.ACTION_HUB_TEST_DATABASE_URL
// The suite writes rows: it runs only against a database on this machine.
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('ACTION_HUB_TEST_DATABASE_URL must point at 127.0.0.1 or localhost: this suite writes rows')
}
const maybe = url ? describe : describe.skip

type HubCaller = import('@/application/action-hub/GetActionHubUseCase').HubCaller

maybe('the Action Hub on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let hub: import('@/application/action-hub/GetActionHubUseCase').GetActionHubUseCase

  const PREFIX = `AH${String(Date.now()).slice(-5)}`
  const NOW = new Date()
  let n = 0

  const emptyBoard = async () => ({ today: '2026-12-04', leaf: null, prices: null, payable: null, dry_stock: null, receivables: null, alerts: [] })
  const caller = (htx: string, userId: string, role: 'manager' | 'officer' | 'accountant', over: object = {}): HubCaller => ({ userId, role, htxCode: htx, htxProfileId: `profile-${htx}`, enabledPacks: ['tea-core'], ...over })
  const newTask = (htx: string, assigneeRef: string, titleVi: string) => ({
    htxCode: htx, proposalId: require('crypto').randomUUID() as string, titleVi, noteVi: null, dueDate: '2026-12-05', assigneeKind: 'user' as const, assigneeRef,
    assigneeName: assigneeRef, sourceKind: 'manual', sourceSessionId: null, sourceProposalId: null,
  })
  // An open ticket opened three days ago: past both SLA targets.
  const newTicket = async (htx: string, ownerUserId: string): Promise<string> => {
    const session = (
      await prisma.$queryRaw<{ id: string }[]>`
        INSERT INTO platform.chat_sessions (htx_code, channel, external_user_id, workflow_kind, status, handed_off_at, last_message_at)
        VALUES (${htx}, 'telegram', ${String(4_000_000_000 + ++n)}, 'sales', 'handed_off', now(), now()) RETURNING id::text AS id`
    )[0].id
    return (
      await prisma.$queryRaw<{ id: string }[]>`
        INSERT INTO platform.care_tickets (htx_code, session_id, source_channel, source_id, status, owner_user_id, opened_at)
        VALUES (${htx}, ${session}::uuid, 'telegram', ${`ah-${PREFIX}-${n}`}, 'open', ${ownerUserId}, now() - interval '3 days') RETURNING id::text AS id`
    )[0].id
  }

  beforeAll(() => {
    process.env.DATABASE_URL = url
    process.env.DXOS_CARE_TICKETS = '1'
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    const { GetActionHubUseCase } = require('@/application/action-hub/GetActionHubUseCase')
    const { actionHubSources } = require('@/lib/api/action-hub')
    const { PostgresStaffTaskRepository } = require('@/infrastructure/db/agent/PostgresStaffTaskRepository')
    const { StaffTaskService } = require('@/application/agent/staff/StaffTaskService')
    // The directory and the acceptor resolver are only read for a task awaiting acceptance; none is created here.
    const service = new StaffTaskService(new PostgresStaffTaskRepository(), { usersStrict: jest.fn(), usersStrictWithRoles: jest.fn() }, { resolve: jest.fn() })
    hub = new GetActionHubUseCase({ ...actionHubSources(), tasks: (c: HubCaller, scope: 'mine' | 'accept') => service.list(c, scope, ['open', 'in_progress']), board: emptyBoard })
  })
  afterAll(async () => {
    delete process.env.DXOS_CARE_TICKETS
    const like = `${PREFIX}%`
    await prisma.$executeRaw`DELETE FROM platform.agent_proposals WHERE htx_code LIKE ${like}`
    await prisma.$executeRaw`DELETE FROM platform.staff_tasks WHERE htx_code LIKE ${like}`
    await prisma.$executeRaw`DELETE FROM platform.strategy_plans WHERE htx_code LIKE ${like}`
    await prisma.$executeRaw`DELETE FROM platform.care_tickets WHERE htx_code LIKE ${like}`
    await prisma.$executeRaw`DELETE FROM platform.chat_sessions WHERE htx_code LIKE ${like}`
    await prisma.$disconnect()
  })

  it('tasks_mine holds the caller\'s own open tasks only: not another user of the cooperative, not another cooperative', async () => {
    const a = `${PREFIX}A1`
    const b = `${PREFIX}B1`
    const { PostgresStaffTaskRepository } = require('@/infrastructure/db/agent/PostgresStaffTaskRepository')
    const tasks = new PostgresStaffTaskRepository()
    expect(await tasks.createFromApproval(newTask(a, 'user-1', 'Việc của người 1'))).toBe('created')
    expect(await tasks.createFromApproval(newTask(a, 'user-2', 'Việc của người 2'))).toBe('created')
    expect(await tasks.createFromApproval(newTask(b, 'user-1', 'Việc của HTX khác'))).toBe('created')
    const result = await hub.execute(caller(a, 'user-1', 'officer'), NOW)
    const mine = result.blocks.find((x) => x.key === 'tasks_mine')!
    expect(mine.state).toBe('ok')
    expect(mine.items.map((i) => i.titleVi)).toEqual(['Việc của người 1'])
    const other = await hub.execute(caller(b, 'user-1', 'officer'), NOW)
    expect(other.blocks.find((x) => x.key === 'tasks_mine')!.items.map((i) => i.titleVi)).toEqual(['Việc của HTX khác'])
  })

  it('care_at_risk lists the tickets of the caller\'s cooperative only; an officer only their own', async () => {
    const a = `${PREFIX}A2`
    const b = `${PREFIX}B2`
    const own = await newTicket(a, 'user-1')
    const colleague = await newTicket(a, 'user-2')
    const foreign = await newTicket(b, 'user-1')
    const ids = async (c: HubCaller) => (await hub.execute(c, NOW)).blocks.find((x) => x.key === 'care_at_risk')!.items.map((i) => i.id).sort()
    expect(await ids(caller(a, 'mgr-1', 'manager'))).toEqual([own, colleague].sort())
    expect(await ids(caller(a, 'user-1', 'officer'))).toEqual([own])
    expect(await ids(caller(b, 'mgr-9', 'manager'))).toEqual([foreign])
    const manager = await hub.execute(caller(a, 'mgr-1', 'manager'), NOW)
    expect(manager.blocks.find((x) => x.key === 'care_at_risk')!.items.every((i) => i.overdue)).toBe(true)
  })

  it('an accountant-started settlement.payout waits for that accountant, for no other accountant, and is a decision for the manager', async () => {
    const a = `${PREFIX}A4`
    const { PrismaProposalRepository } = require('@/infrastructure/db/agent/PrismaProposalRepository')
    const created = await new PrismaProposalRepository().create({
      htxCode: a, runId: null, agent: 'assistant', kind: 'settlement.payout', payload: {}, reasonVi: 'Chi tiền kỳ quyết toán',
      evidence: { rows: [], sha256: 'e' }, confidence: null, risk: 'high', origin: 'user', requestedBy: 'acc-1', requestedByName: 'Kế toán 1', requestedByRole: 'accountant',
      dedupeKey: 'po-a4', subjects: [], expiresAt: new Date(Date.now() + 3600_000),
    })
    const items = async (c: HubCaller) => (await hub.execute(c, NOW)).blocks.find((x) => x.key === 'proposals_to_decide')!.items.map((i) => [i.id, i.action])
    expect(await items(caller(a, 'acc-1', 'accountant'))).toEqual([[created.id, 'wait_for_approval']])
    expect(await items(caller(a, 'acc-2', 'accountant'))).toEqual([])
    expect(await items(caller(a, 'mgr-1', 'manager'))).toEqual([[created.id, 'decide_proposal']])
    expect(await items(caller(a, 'off-1', 'officer'))).toEqual([])
    expect(await items(caller(`${PREFIX}B4`, 'acc-1', 'accountant'))).toEqual([])
  })

  it('goalLabelVi: two cooperatives with the same goal key and different labels; a manager and the officer who owns the task get the label of their own cooperative only', async () => {
    const a = `${PREFIX}A5`
    const b = `${PREFIX}B5`
    const { PostgresStaffTaskRepository } = require('@/infrastructure/db/agent/PostgresStaffTaskRepository')
    const { PrismaStrategyPlanRepository } = require('@/infrastructure/db/agent/PrismaStrategyPlanRepository')
    const { seasonOfDay } = require('@/domain/agent/strategy')
    const { vnDayOf } = require('@/application/agent/campaign/vn-day')
    const season = seasonOfDay(vnDayOf(NOW))
    const plans = new PrismaStrategyPlanRepository()
    for (const [htx, label] of [[a, 'Nhãn của A'], [b, 'Nhãn của B']]) {
      const goals = [{ key: 'g_a', label_vi: label, unit_vi: 'kg', baseline: 1, target: 2, direction: 'up' }]
      const draft = await plans.insertDraftIfNone({ htxCode: htx, season, goals, priorities: [], initiatives: [], warnings: [], runId: null })
      expect(await plans.adopt(htx, draft!.id, 'mgr-1', NOW)).toBe('adopted')
      expect(await new PostgresStaffTaskRepository().createFromApproval({ ...newTask(htx, 'user-1', 'Việc có mục tiêu'), goalKey: 'g_a' })).toBe('created')
    }
    const label = async (c: HubCaller) => (await hub.execute(c, NOW)).blocks.find((x) => x.key === 'tasks_mine')!.items.map((i) => i.goalLabelVi)
    expect(await label(caller(a, 'user-1', 'manager'))).toEqual(['Nhãn của A'])
    expect(await label(caller(b, 'user-1', 'manager'))).toEqual(['Nhãn của B'])
    expect(await label(caller(a, 'user-1', 'officer'))).toEqual(['Nhãn của A'])
    expect(await label(caller(b, 'user-1', 'officer'))).toEqual(['Nhãn của B'])
    expect(await label(caller(a, 'user-9', 'officer'))).toEqual([])
  })

  it('writes nothing: the rows are the same after the read', async () => {
    const a = `${PREFIX}A3`
    await newTicket(a, 'user-1')
    const count = async () => (await prisma.$queryRaw<{ n: number }[]>`SELECT (SELECT count(*) FROM platform.staff_tasks WHERE htx_code = ${a}) + (SELECT count(*) FROM platform.care_tickets WHERE htx_code = ${a}) + (SELECT count(*) FROM platform.agent_proposals WHERE htx_code = ${a}) AS n`)[0].n
    const before = await count()
    await hub.execute(caller(a, 'user-1', 'manager'), NOW)
    expect(await count()).toEqual(before)
  })
})
