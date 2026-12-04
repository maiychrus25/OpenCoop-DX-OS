/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with every migration and platform/postgres/init/*.sql applied, and only when
// TWO_PERSON_MONEY_TEST_DATABASE_URL is set (scripts/db-integration.sh sets it). Cooperatives carry a per-run suffix.

export {}

const url = process.env.TWO_PERSON_MONEY_TEST_DATABASE_URL
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('TWO_PERSON_MONEY_TEST_DATABASE_URL must point at 127.0.0.1 or localhost')
}
const maybe = url ? describe : describe.skip

type Kind = 'ticket.void' | 'settlement.payout' | 'ledger.adjust'
type Role = 'manager' | 'accountant'

maybe('two people for money on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let CreateRequest: typeof import('@/application/agent/CreateMoneyRequestUseCase').CreateMoneyRequestUseCase
  let Decide: typeof import('@/application/agent/DecideProposalUseCase').DecideProposalUseCase
  let Withdraw: typeof import('@/application/agent/WithdrawMoneyRequestUseCase').WithdrawMoneyRequestUseCase
  let proposals: import('@/infrastructure/db/agent/PrismaProposalRepository').PrismaProposalRepository
  let uc: typeof import('@/application/ledger/SettlementUseCases')
  let VoidUseCase: typeof import('@/application/weighing/VoidFreshLeafTicketUseCase').VoidFreshLeafTicketUseCase

  const run = String(Date.now())
  const htxCode = `TP${run.slice(-5)}`
  const BANK_ACCOUNT = '8600201001234'
  let htxId = ''
  let parcelId = ''
  let gradeId = ''
  let periodId = ''
  let seq = 0
  const saved: Record<string, string | undefined> = {}
  const KEYS = ['DXOS_MONEY_STEP_UP', 'DXOS_TWO_PERSON_MONEY','DXOS_EMERGENCY_SELF_APPROVAL', 'DXOS_EMERGENCY_SELF_APPROVAL_MAX_VND', 'DXOS_DEMO_REALM', 'DXOS_DEMO_SELF_APPROVAL']

  const tenant = (userId: string, role: Role) => ({ userId, role, htxCode, htxProfileId: htxId, userName: userId })
  const accountantA = () => tenant('acc-A', 'accountant')
  const managerB = () => tenant('mgr-B', 'manager')
  const managerM = () => tenant('mgr-M', 'manager')

  const newHousehold = async () => {
    seq += 1
    return prisma.household.create({
      data: { name: `Hộ ${seq}`, phone: `09${run.slice(-6)}${String(seq).padStart(2, '0')}`, htx_profile_id: htxId, bank_bin: '970405', bank_account: BANK_ACCOUNT, bank_account_name: 'NGUYEN VAN A' },
    })
  }

  /** One subject per kind, fresh each call, with the payload that asks for the money action and a reader of its state. */
  async function subject(kind: Kind) {
    const household = await newHousehold()
    if (kind === 'ticket.void') {
      seq += 1
      const ticket = await prisma.freshLeafTicket.create({
        data: { htx_profile_id: htxId, ticket_no: `${htxCode}-PC-${seq}`, household_id: household.id, parcel_id: parcelId, grade_id: gradeId, weighed_at: new Date(), gross_kg: '10.0', deduction_pct: '0', net_kg: '10.0', price_vnd_per_kg: 20000, amount_vnd: BigInt(200000), created_by_id: 'acc-A' },
      })
      return {
        payload: { ticket_id: ticket.id, reason: 'Cân nhầm hộ' },
        subjectId: ticket.id,
        amount: BigInt(200000),
        change: () => prisma.freshLeafTicket.update({ where: { id: ticket.id }, data: { net_kg: '11.0' } }),
        state: async () => {
          const t = await prisma.freshLeafTicket.findUniqueOrThrow({ where: { id: ticket.id } })
          return { written: t.status === 'VOIDED', by: t.voided_by_id, writes: t.status === 'VOIDED' ? 1 : 0 }
        },
      }
    }
    if (kind === 'settlement.payout') {
      const line = await prisma.memberSettlement.create({
        data: { period_id: periodId, household_id: household.id, leaf_net_kg: '1.0', leaf_amount_vnd: BigInt(400000), advances_vnd: BigInt(0), debt_in_vnd: BigInt(0), payable_vnd: BigInt(400000), debt_out_vnd: BigInt(0) },
      })
      return {
        payload: { period_id: periodId, line_id: line.id, method: 'CASH' },
        subjectId: line.id,
        amount: BigInt(400000),
        change: () => prisma.memberSettlement.update({ where: { id: line.id }, data: { payable_vnd: BigInt(400001) } }),
        state: async () => {
          const l = await prisma.memberSettlement.findUniqueOrThrow({ where: { id: line.id } })
          const entries = await prisma.memberLedgerEntry.count({ where: { settlement_id: line.id, entry_type: 'PAYOUT' } })
          return { written: l.paid_at !== null, by: l.paid_by_id, writes: entries }
        },
      }
    }
    return {
      payload: { household_id: household.id, amount_vnd: '-50000', reason: 'Sửa số dư sai' },
      subjectId: household.id,
      amount: BigInt(50000),
      change: () => prisma.memberLedgerEntry.create({ data: { htx_profile_id: htxId, household_id: household.id, entry_type: 'ADJUSTMENT', amount_vnd: BigInt(1), note: 'đổi giữa chừng', created_by_id: 'other' } }),
      state: async () => {
        const entries = await prisma.memberLedgerEntry.findMany({ where: { household_id: household.id, note: 'Sửa số dư sai' } })
        return { written: entries.length > 0, by: entries[0]?.created_by_id ?? null, writes: entries.length }
      },
    }
  }

  const request = (who: ReturnType<typeof accountantA>, kind: Kind, payload: Record<string, unknown>) =>
    new CreateRequest(proposals).execute({ tenant: who, userName: who.userId, kind, payload }).then((r) => r.proposalId)
  const decide = (who: ReturnType<typeof accountantA>, id: string, channel: 'web' | 'telegram' = 'web', note?: string) =>
    new Decide(proposals).execute({ proposalId: id, tenant: who, userName: who.userId, decision: 'approve', channel, note })
  const row = (id: string) => proposals.findById(htxCode, id)

  beforeAll(async () => {
    for (const k of KEYS) { saved[k] = process.env[k]; delete process.env[k] }
    process.env.DXOS_TWO_PERSON_MONEY = '1'
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    CreateRequest = require('@/application/agent/CreateMoneyRequestUseCase').CreateMoneyRequestUseCase
    Decide = require('@/application/agent/DecideProposalUseCase').DecideProposalUseCase
    Withdraw = require('@/application/agent/WithdrawMoneyRequestUseCase').WithdrawMoneyRequestUseCase
    proposals = new (require('@/infrastructure/db/agent/PrismaProposalRepository').PrismaProposalRepository)()
    uc = require('@/application/ledger/SettlementUseCases')
    VoidUseCase = require('@/application/weighing/VoidFreshLeafTicketUseCase').VoidFreshLeafTicketUseCase
    const htx = await prisma.htxProfile.create({ data: { name: 'HTX hai người', address: 'x', crop_types: [], htx_code: htxCode } })
    htxId = htx.id
    const first = await newHousehold()
    parcelId = (await prisma.parcel.create({ data: { parcel_code: `P-${run}`, household_id: first.id, crop_type: 'Chè', area_ha: 1, status: 'TENDING' } })).id
    gradeId = (await prisma.leafGrade.create({ data: { htx_profile_id: htxId, name: `Loại 1 ${run}` } })).id
    periodId = (await prisma.settlementPeriod.create({ data: { htx_profile_id: htxId, code: `${htxCode}-QT-1`, date_from: new Date('2026-11-01T00:00:00Z'), date_to: new Date('2026-11-10T00:00:00Z'), status: 'CLOSED', created_by_id: 'mgr-B', closed_at: new Date('2026-11-20T00:00:00Z') } })).id
  })

  afterAll(async () => {
    for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] }
    await prisma.$disconnect()
  })

  describe.each(['ticket.void', 'settlement.payout', 'ledger.adjust'] as const)('%s', (kind) => {
    it('a request by the accountant writes no money; the other manager approves and the money is written once, under the requester', async () => {
      const s = await subject(kind)
      const id = await request(accountantA(), kind, s.payload)
      expect(await s.state()).toMatchObject({ written: false, writes: 0 })
      expect(await row(id)).toMatchObject({ status: 'proposed', requestedBy: 'acc-A', origin: 'user', kind })

      expect((await decide(managerB(), id)).outcome).toBe('executed')
      expect(await s.state()).toEqual({ written: true, by: 'acc-A', writes: 1 })
      expect(await row(id)).toMatchObject({ status: 'executed', decidedBy: 'mgr-B', requestedBy: 'acc-A' })
    })

    it('a manager who asks cannot approve their own request, on web or Telegram; nothing changes; a different manager can', async () => {
      const s = await subject(kind)
      const id = await request(managerM(), kind, s.payload)
      expect(await decide(managerM(), id, 'web')).toEqual({ outcome: 'self_approval' })
      expect(await decide(managerM(), id, 'telegram')).toEqual({ outcome: 'self_approval' })
      expect(await s.state()).toMatchObject({ written: false, writes: 0 })
      expect((await row(id))?.status).toBe('proposed')
      expect((await decide(managerB(), id)).outcome).toBe('executed')
      expect(await s.state()).toEqual({ written: true, by: 'mgr-M', writes: 1 })
    })

    it('a second approval and a repeated request write nothing more', async () => {
      const s = await subject(kind)
      const id = await request(accountantA(), kind, s.payload)
      expect(await request(accountantA(), kind, s.payload)).toBe(id)
      const [first, second] = await Promise.all([decide(managerB(), id), decide(tenant('mgr-C', 'manager'), id)])
      expect([first.outcome, second.outcome].sort()).toEqual(['already_decided', 'executed'])
      expect((await decide(managerB(), id)).outcome).toBe('already_decided')
      expect(await s.state()).toMatchObject({ written: true, writes: 1 })
    })

    it('a request whose row changed meanwhile is stale and is not carried out', async () => {
      const s = await subject(kind)
      const id = await request(accountantA(), kind, s.payload)
      await s.change()
      const before = await s.state()
      expect((await decide(managerB(), id)).outcome).toBe('stale')
      expect(await s.state()).toEqual(before)
      expect((await row(id))?.status).toBe('stale')
    })

    it('a withdrawn request cannot be approved and the money stays as it was', async () => {
      const s = await subject(kind)
      const id = await request(accountantA(), kind, s.payload)
      await new Withdraw(proposals).execute({ tenant: accountantA(), userName: 'acc-A', proposalId: id })
      expect(await row(id)).toMatchObject({ status: 'rejected', decisionNote: 'Người gửi rút lại' })
      expect((await decide(managerB(), id)).outcome).toBe('already_decided')
      expect(await s.state()).toMatchObject({ written: false, writes: 0 })
    })

    it('the audit trail of one full run names requester, approver, channel, kind and subject, and holds no bank account', async () => {
      const s = await subject(kind)
      const id = await request(accountantA(), kind, s.payload)
      await decide(managerB(), id, 'web')
      const events = await prisma.$queryRaw<{ op: string; actor: string | null; new_data: Record<string, unknown> }[]>`
        SELECT op, actor, new_data FROM audit.events WHERE row_id = ${id} ORDER BY id`
      const byOp = Object.fromEntries(events.map((e) => [e.op, e]))
      expect(Object.keys(byOp)).toEqual(expect.arrayContaining(['agent.proposal.created', 'agent.proposal.approved', 'agent.proposal.executed']))
      expect(byOp['agent.proposal.created'].new_data).toMatchObject({ actor: 'user:acc-A', kind, subject_ids: [s.subjectId], origin: 'user', channel: 'web' })
      expect(byOp['agent.proposal.approved'].new_data).toMatchObject({ actor: 'user:mgr-B', role: 'manager', kind, channel: 'web' })
      expect(byOp['agent.proposal.executed'].new_data).toMatchObject({ actor: 'user:mgr-B', kind, subject_ids: [s.subjectId] })
      const everything = JSON.stringify(events)
      expect(everything).not.toContain(BANK_ACCOUNT)
      expect(everything).not.toMatch(/bank_account/i)
    })
  })

  describe('an approved adjustment whose status write was lost (interrupted)', () => {
    it('reads as executed, and asking again is refused so the money is not written twice', async () => {
      const { derivedRequestStatus } = require('@/application/agent/money-request-status')
      const { isMoneyRequestWritten } = require('@/infrastructure/db/agent/PrismaMoneyRequestReader')
      const s = await subject('ledger.adjust')
      const id = await request(accountantA(), 'ledger.adjust', s.payload)
      expect((await decide(managerB(), id)).outcome).toBe('executed')
      // The state a crash between the money write and markExecuted leaves after failInterrupted ran.
      await prisma.$executeRaw`UPDATE platform.agent_proposals SET status = 'failed', result = '{"error":"interrupted"}'::jsonb WHERE id = ${id}::uuid`
      const stored = await row(id)
      expect(stored).toMatchObject({ status: 'failed' })
      expect(await derivedRequestStatus(stored, new Date(), isMoneyRequestWritten)).toBe('executed')
      await expect(request(accountantA(), 'ledger.adjust', s.payload)).rejects.toMatchObject({ code: 'REQUEST_ALREADY_DONE' })
      expect(await s.state()).toMatchObject({ written: true, writes: 1 })
    })
  })

  describe('a request that cannot run is refused at once', () => {
    it('a voided ticket, a paid line and a second asker are refused, and nothing is stored', async () => {
      const t = await subject('ticket.void')
      await prisma.freshLeafTicket.update({ where: { id: t.subjectId }, data: { status: 'VOIDED' } })
      await expect(request(accountantA(), 'ticket.void', t.payload)).rejects.toMatchObject({ code: 'TICKET_VOIDED' })
      const p = await subject('settlement.payout')
      await prisma.memberSettlement.update({ where: { id: p.subjectId }, data: { paid_at: new Date() } })
      await expect(request(accountantA(), 'settlement.payout', p.payload)).rejects.toMatchObject({ code: 'ALREADY_PAID' })
      const a = await subject('ledger.adjust')
      const id = await request(accountantA(), 'ledger.adjust', a.payload)
      await expect(request(managerM(), 'ledger.adjust', a.payload)).rejects.toMatchObject({ code: 'REQUEST_ALREADY_OPEN' })
      expect(await request(accountantA(), 'ledger.adjust', a.payload)).toBe(id)
    })
  })

  describe('the use case itself refuses a direct call', () => {
    it('void, payout and adjustment each answer SECOND_PERSON_REQUIRED and write nothing', async () => {
      const t = await subject('ticket.void')
      const p = await subject('settlement.payout')
      const a = await subject('ledger.adjust')
      const { PrismaFreshLeafTicketRepository } = require('@/infrastructure/db/weighing/PrismaFreshLeafTicketRepository')
      const { PrismaSettlementRepository } = require('@/infrastructure/db/ledger/PrismaSettlementRepository')
      const actor = managerB()
      await expect(new VoidUseCase(new PrismaFreshLeafTicketRepository()).execute(actor, (t.payload as { ticket_id: string }).ticket_id, 'Cân nhầm hộ')).rejects.toMatchObject({ code: 'SECOND_PERSON_REQUIRED' })
      await expect(new uc.RecordPayoutUseCase(new PrismaSettlementRepository()).execute(actor, periodId, (p.payload as { line_id: string }).line_id, { method: 'CASH' })).rejects.toMatchObject({ code: 'SECOND_PERSON_REQUIRED' })
      await expect(new uc.CreateLedgerAdjustmentUseCase(new PrismaSettlementRepository()).execute(actor, a.payload as { household_id: string; amount_vnd: string; reason: string })).rejects.toMatchObject({ code: 'SECOND_PERSON_REQUIRED' })
      for (const s of [t, p, a]) expect(await s.state()).toMatchObject({ written: false, writes: 0 })
    })
  })

  describe('the emergency self-approval', () => {
    const REASON = 'Mất điện, cần chi gấp trong ngày'
    const enable = (limit: string) => { process.env.DXOS_EMERGENCY_SELF_APPROVAL = '1'; process.env.DXOS_EMERGENCY_SELF_APPROVAL_MAX_VND = limit }
    afterEach(() => { delete process.env.DXOS_EMERGENCY_SELF_APPROVAL; delete process.env.DXOS_EMERGENCY_SELF_APPROVAL_MAX_VND })

    it.each(['ticket.void', 'settlement.payout', 'ledger.adjust'] as const)('%s: a manager approves their own request at the limit; the row and the audit say so', async (kind) => {
      const s = await subject(kind)
      const id = await request(managerM(), kind, s.payload)
      enable(s.amount.toString())
      expect((await decide(managerM(), id, 'web', REASON)).outcome).toBe('executed')
      expect(await s.state()).toEqual({ written: true, by: 'mgr-M', writes: 1 })
      expect(await row(id)).toMatchObject({ decidedBy: 'mgr-M', requestedBy: 'mgr-M', decisionNote: `Tự duyệt khẩn cấp: ${REASON}` })
      const [event] = await prisma.$queryRaw<{ new_data: Record<string, unknown> }[]>`
        SELECT new_data FROM audit.events WHERE row_id = ${id} AND op = 'money.emergency_self_approval'`
      expect(event.new_data).toMatchObject({
        requester_id: 'mgr-M', approver_id: 'mgr-M', kind, subject_ids: [s.subjectId], amount_vnd: s.amount.toString(), limit_vnd: s.amount.toString(), reason: REASON,
        switches: { two_person_money: true, emergency_self_approval: true, emergency_max_vnd: s.amount.toString(), demo_realm: false, demo_self_approval: false },
      })
    })

    it('one dong above the limit, a short reason, Telegram and an accountant are all refused and nothing is written', async () => {
      const s = await subject('ticket.void')
      const id = await request(managerM(), 'ticket.void', s.payload)
      enable((s.amount - BigInt(1)).toString())
      expect(await decide(managerM(), id, 'web', REASON)).toEqual({ outcome: 'self_approval' })
      enable(s.amount.toString())
      expect(await decide(managerM(), id, 'web', 'quá ngắn')).toEqual({ outcome: 'self_approval' })
      expect(await decide(managerM(), id, 'telegram')).toEqual({ outcome: 'self_approval' })
      const mine = await request(accountantA(), 'ticket.void', (await subject('ticket.void')).payload)
      await expect(decide(accountantA(), mine, 'web', REASON)).rejects.toThrow()
      expect(await s.state()).toMatchObject({ written: false, writes: 0 })
      const events = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM audit.events WHERE row_id = ${id} AND op = 'money.emergency_self_approval'`
      expect(events[0].n).toBe(0)
    })
  })
  describe('the demo self-approval', () => {
    const executedEvent = async (id: string) =>
      (await prisma.$queryRaw<{ new_data: Record<string, unknown> }[]>`SELECT new_data FROM audit.events WHERE row_id = ${id} AND op = 'agent.proposal.executed'`)[0].new_data

    const REASON = 'Bản demo, thử luồng chi tiền'
    const enable = () => { process.env.DXOS_DEMO_REALM = '1'; process.env.DXOS_DEMO_SELF_APPROVAL = '1' }
    afterEach(() => { delete process.env.DXOS_DEMO_REALM; delete process.env.DXOS_DEMO_SELF_APPROVAL; delete process.env.DXOS_EMERGENCY_SELF_APPROVAL; delete process.env.DXOS_EMERGENCY_SELF_APPROVAL_MAX_VND })

    it.each(['ticket.void', 'settlement.payout', 'ledger.adjust'] as const)('%s: a manager approves their own request; the row and the audit say demo and synthetic', async (kind) => {
      const s = await subject(kind)
      const id = await request(managerM(), kind, s.payload)
      enable()
      expect((await decide(managerM(), id, 'web', REASON)).outcome).toBe('executed')
      expect(await s.state()).toEqual({ written: true, by: 'mgr-M', writes: 1 })
      expect(await row(id)).toMatchObject({ decidedBy: 'mgr-M', requestedBy: 'mgr-M', decisionNote: `Tự duyệt (bản demo): ${REASON}` })
      const [event] = await prisma.$queryRaw<{ new_data: Record<string, unknown> }[]>`
        SELECT new_data FROM audit.events WHERE row_id = ${id} AND op = 'money.demo_self_approval'`
      expect(event.new_data).toMatchObject({
        requester_id: 'mgr-M', approver_id: 'mgr-M', kind, subject_ids: [s.subjectId], amount_vnd: s.amount.toString(), reason: REASON,
        demo: true, data_status: 'synthetic',
        switches: { two_person_money: true, demo_realm: true, demo_self_approval: true, emergency_self_approval: false },
      })
      const emergency = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM audit.events WHERE row_id = ${id} AND op = 'money.emergency_self_approval'`
      expect(emergency[0].n).toBe(0)
      // the executed event lists the ids the money write produced, so it carries the marker too
      expect(await executedEvent(id)).toMatchObject({ demo: true, data_status: 'synthetic', kind })
    })

    it('a demo self-approval whose status write was lost is failed as interrupted with the demo marker, and an ordinary one is not marked', async () => {
      const lose = (id: string) => prisma.$executeRaw`UPDATE platform.agent_proposals SET status = 'approved', executed_at = NULL, result = NULL, decided_at = now() - interval '11 minutes' WHERE id = ${id}::uuid`
      const failedEvent = async (id: string) =>
        (await prisma.$queryRaw<{ new_data: Record<string, unknown> }[]>`SELECT new_data FROM audit.events WHERE row_id = ${id} AND op = 'agent.proposal.failed'`)[0].new_data
      enable()
      const demoSubject = await subject('ledger.adjust')
      const demoId = await request(managerM(), 'ledger.adjust', demoSubject.payload)
      expect((await decide(managerM(), demoId, 'web', REASON)).outcome).toBe('executed')
      const plainSubject = await subject('ledger.adjust')
      const plainId = await request(accountantA(), 'ledger.adjust', plainSubject.payload)
      expect((await decide(managerB(), plainId)).outcome).toBe('executed')
      // the state a crash between the money write and markExecuted leaves, ten minutes old
      await lose(demoId)
      await lose(plainId)
      const { PrismaProposalRepository } = require('@/infrastructure/db/agent/PrismaProposalRepository')
      await new PrismaProposalRepository().list(htxCode, { statuses: ['failed'] })
      expect(await failedEvent(demoId)).toMatchObject({ error: 'interrupted', demo: true, data_status: 'synthetic' })
      expect(await failedEvent(plainId)).toMatchObject({ error: 'interrupted' })
      expect(await failedEvent(plainId)).not.toHaveProperty('demo')
    })

    it('an ordinary approval by another manager and an emergency self-approval leave no demo marker on the executed event', async () => {
      enable()
      const ordinary = await subject('ticket.void')
      const ordinaryId = await request(managerM(), 'ticket.void', ordinary.payload)
      expect((await decide(managerB(), ordinaryId, 'web')).outcome).toBe('executed')
      expect(await executedEvent(ordinaryId)).not.toHaveProperty('demo')
      delete process.env.DXOS_DEMO_SELF_APPROVAL
      process.env.DXOS_EMERGENCY_SELF_APPROVAL = '1'
      const emergency = await subject('ticket.void')
      process.env.DXOS_EMERGENCY_SELF_APPROVAL_MAX_VND = emergency.amount.toString()
      const emergencyId = await request(managerM(), 'ticket.void', emergency.payload)
      expect((await decide(managerM(), emergencyId, 'web', 'Mất điện, cần chi gấp trong ngày')).outcome).toBe('executed')
      expect(await executedEvent(emergencyId)).not.toHaveProperty('demo')
      expect(await executedEvent(emergencyId)).not.toHaveProperty('data_status')
    })

    it('without the demo marker, a short reason, Telegram and an accountant: refused, nothing written, no demo event', async () => {
      const s = await subject('ticket.void')
      const id = await request(managerM(), 'ticket.void', s.payload)
      process.env.DXOS_DEMO_SELF_APPROVAL = '1'
      expect(await decide(managerM(), id, 'web', REASON)).toEqual({ outcome: 'self_approval' })
      enable()
      expect(await decide(managerM(), id, 'web', 'quá ngắn')).toEqual({ outcome: 'self_approval' })
      expect(await decide(managerM(), id, 'telegram')).toEqual({ outcome: 'self_approval' })
      const mine = await request(accountantA(), 'ticket.void', (await subject('ticket.void')).payload)
      await expect(decide(accountantA(), mine, 'web', REASON)).rejects.toThrow()
      expect(await s.state()).toMatchObject({ written: false, writes: 0 })
      const events = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM audit.events WHERE row_id = ${id} AND op = 'money.demo_self_approval'`
      expect(events[0].n).toBe(0)
    })
  })
})
