/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { journalEntryEvidence, journalEntryValues, type EvidenceJournalEntry } from '@/application/agent/actions/journal-evidence'
import { DecideProposalUseCase } from '@/application/agent/DecideProposalUseCase'
import { evidenceDigest } from '@/domain/agent/evidence'
import type { Proposal } from '@/domain/agent/proposal'
import { appActionCatalog } from '@/application/agent/app-actions/default-app-actions'
import { z } from 'zod'
import { DomainError, ForbiddenError, NotFoundError, ValidationError } from '@/domain/errors'
import { logger } from '@/lib/logger'
import type { Tenant } from '@/lib/api/tenant'

const officerTenant: Tenant = { userId: 'off-1', role: 'officer', htxCode: 'TC', htxProfileId: 'htx-tc' }
const farmerTenant: Tenant = { userId: 'far-1', role: 'farmer', htxCode: 'TC', htxProfileId: 'htx-tc' }

function makeEntry(overrides: Partial<EvidenceJournalEntry> = {}): EvidenceJournalEntry {
  return {
    id: 'entry-1',
    parcel_id: 'parcel-1',
    entry_date: new Date('2026-11-20T00:00:00.000Z'),
    activity_type: 'SPRAYING',
    status: 'PENDING_APPROVAL',
    notes: null,
    updated_at: new Date('2026-11-20T00:00:00.000Z'),
    activities: [{ id: 'act-1', activity_detail: 'Phun', product_name: 'Bio', dosage: '10ml', withdrawal_days: 7, safe_harvest_date: null }],
    ...overrides,
  }
}

function makeProposal(entry: EvidenceJournalEntry, overrides: Partial<Proposal> = {}): Proposal {
  const row = journalEntryEvidence(entry)
  return {
    id: '00000000-0000-0000-0000-000000000001',
    htxCode: 'TC',
    runId: null,
    agent: 'journal-review',
    kind: 'journal.reject',
    payload: {
      entry_id: entry.id,
      decision: 'REQUEST_CHANGES',
      reason_code: 'WITHDRAWAL_PERIOD',
      reason_vi: 'Thiếu số ngày cách ly chuẩn 7 ngày',
    },
    reasonVi: 'Số ngày cách ly chưa khớp',
    evidence: { rows: [row], sha256: evidenceDigest([row]) },
    confidence: 0.9,
    risk: 'medium',
    status: 'proposed',
    origin: 'agent',
    requestedBy: null,
    dedupeKey: 'journal.reject:entry-1',
    createdAt: new Date('2026-11-24T00:00:00.000Z'),
    // Far in the future: most cases pass no `now`, so the use case compares this with the real clock.
    expiresAt: new Date('2099-01-01T00:00:00.000Z'),
    decidedBy: null,
    decidedByName: null,
    decidedAt: null,
    decisionChannel: null,
    decisionNote: null,
    editedPayload: null,
    executedAt: null,
    result: null,
    ...overrides,
  }
}

/** The use case with a sleep that records its delays instead of waiting. */
function withSleep(repo: unknown, loaders: unknown, execute: jest.Mock, sleeps: number[]): DecideProposalUseCase {
  return new DecideProposalUseCase(repo as never, loaders as never, execute, undefined, undefined, undefined, undefined, undefined, async (ms) => { sleeps.push(ms) })
}

describe('DecideProposalUseCase (spec tests 4, 5, 33)', () => {
  let entry: EvidenceJournalEntry
  let proposal: Proposal
  let repo: {
    findById: jest.Mock
    claim: jest.Mock
    markRejected: jest.Mock
    markStale: jest.Mock
    markExpired: jest.Mock
    markExecuted: jest.Mock
    markFailed: jest.Mock
    markBookkeepingPending: jest.Mock
  }
  let loaders: { journal_entries: jest.Mock }
  let executeSpy: jest.Mock

  beforeEach(() => {
    entry = makeEntry()
    proposal = makeProposal(entry)
    repo = {
      findById: jest.fn(async () => proposal),
      claim: jest.fn(async (_htx, _id, decision) => {
        if (proposal.status !== 'proposed') return null
        proposal = {
          ...proposal,
          status: 'approved',
          decidedBy: decision.userId,
          decidedByName: decision.userName,
          decidedAt: new Date('2026-11-24T01:00:00.000Z'),
        }
        return proposal
      }),
      markRejected: jest.fn(async () => ({ ...proposal, status: 'rejected' as const })),
      markStale: jest.fn(async () => true),
      markExpired: jest.fn(async () => true),
      markExecuted: jest.fn(async () => true),
      markBookkeepingPending: jest.fn(async () => true), markFailed: jest.fn(async () => true),
    }
    loaders = { journal_entries: jest.fn(async () => journalEntryValues(entry)) }
    executeSpy = jest.fn(async () => ({ entry_id: entry.id, status: 'REQUEST_CHANGES' }))
  })

  test('hides a proposal of another kind from an accountant with a 404 (review focus 1)', async () => {
    const useCase = new DecideProposalUseCase(repo, loaders, executeSpy)
    await expect(
      useCase.execute({ proposalId: proposal.id, tenant: { ...officerTenant, role: 'accountant' }, userName: 'Kế toán', decision: 'approve', channel: 'web' })
    ).rejects.toThrow(NotFoundError)
    expect(repo.claim).not.toHaveBeenCalled()
    expect(executeSpy).not.toHaveBeenCalled()
  })

  test('forbids farmer without approver role before mutating state', async () => {
    const useCase = new DecideProposalUseCase(repo, loaders, executeSpy)
    await expect(
      useCase.execute({ proposalId: proposal.id, tenant: farmerTenant, userName: 'Farmer', decision: 'approve', channel: 'web' })
    ).rejects.toThrow(ForbiddenError)
    expect(repo.claim).not.toHaveBeenCalled()
    expect(executeSpy).not.toHaveBeenCalled()
  })

  test('executes exactly once when two approvals race', async () => {
    const useCase = new DecideProposalUseCase(repo, loaders, executeSpy)
    const [first, second] = await Promise.all([
      useCase.execute({ proposalId: proposal.id, tenant: officerTenant, userName: 'Cán bộ 1', decision: 'approve', channel: 'web' }),
      useCase.execute({ proposalId: proposal.id, tenant: officerTenant, userName: 'Cán bộ 2', decision: 'approve', channel: 'telegram' }),
    ])

    expect([first.outcome, second.outcome].sort()).toEqual(['already_decided', 'executed'])
    expect(executeSpy).toHaveBeenCalledTimes(1)
  })

  test('marks proposal stale and skips execution when source row changed', async () => {
    loaders.journal_entries.mockResolvedValueOnce(journalEntryValues(makeEntry({ status: 'APPROVED' })))
    const useCase = new DecideProposalUseCase(repo, loaders, executeSpy)

    const outcome = await useCase.execute({
      proposalId: proposal.id,
      tenant: officerTenant,
      userName: 'Cán bộ',
      decision: 'approve',
      channel: 'web',
    })

    expect(outcome).toEqual({ outcome: 'stale' })
    expect(repo.markStale).toHaveBeenCalledTimes(1)
    expect(repo.claim).not.toHaveBeenCalled()
    expect(executeSpy).not.toHaveBeenCalled()
  })

  test('marks proposal expired when expiresAt has passed', async () => {
    const useCase = new DecideProposalUseCase(repo, loaders, executeSpy)
    const outcome = await useCase.execute({
      proposalId: proposal.id,
      tenant: officerTenant,
      userName: 'Cán bộ',
      decision: 'approve',
      channel: 'web',
      now: new Date('2099-01-02T00:00:00.000Z'),
    })

    expect(outcome).toEqual({ outcome: 'expired' })
    expect(repo.markExpired).toHaveBeenCalledTimes(1)
    expect(executeSpy).not.toHaveBeenCalled()
  })

  test('reject requires a non-empty note', async () => {
    const useCase = new DecideProposalUseCase(repo, loaders, executeSpy)
    await expect(
      useCase.execute({ proposalId: proposal.id, tenant: officerTenant, userName: 'Cán bộ', decision: 'reject', note: '   ', channel: 'web' })
    ).rejects.toThrow(ValidationError)
    expect(repo.markRejected).not.toHaveBeenCalled()
  })

  test('rejects edits to non-editable payload fields and applies editable reason_vi', async () => {
    const useCase = new DecideProposalUseCase(repo, loaders, executeSpy)
    await expect(
      useCase.execute({
        proposalId: proposal.id,
        tenant: officerTenant,
        userName: 'Cán bộ',
        decision: 'approve',
        editedPayload: { entry_id: 'other-entry' },
        channel: 'web',
      })
    ).rejects.toThrow(ValidationError)

    const ok = await useCase.execute({
      proposalId: proposal.id,
      tenant: officerTenant,
      userName: 'Cán bộ',
      decision: 'approve',
      editedPayload: { reason_vi: 'Vui lòng ghi rõ 7 ngày cách ly' },
      channel: 'web',
    })
    expect(ok).toEqual({ outcome: 'executed', result: { entry_id: 'entry-1', status: 'REQUEST_CHANGES' } })
    expect(executeSpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ reason_vi: 'Vui lòng ghi rõ 7 ngày cách ly' }),
      officerTenant,
      { requestedBy: null, proposalId: expect.any(String) }
    )
  })

  test('marks failed when execution throws', async () => {
    executeSpy.mockRejectedValueOnce(new Error('DB write error'))
    const useCase = new DecideProposalUseCase(repo, loaders, executeSpy)

    const outcome = await useCase.execute({
      proposalId: proposal.id,
      tenant: officerTenant,
      userName: 'Cán bộ',
      decision: 'approve',
      channel: 'web',
    })

    expect(outcome).toEqual({ outcome: 'failed', error: 'Không thể thực hiện đề xuất. Vui lòng thử lại sau.' })
    expect(repo.markFailed).toHaveBeenCalledWith(
      officerTenant.htxCode,
      proposal.id,
      'Không thể thực hiện đề xuất. Vui lòng thử lại sau.',
      expect.objectContaining({ actorId: 'off-1', agent: 'journal-review', kind: 'journal.reject', subjectIds: ['entry-1'] }),
      'bookkeeping_or_infra_error'
    )
  })

  test('stores and shows a domain error message as it is', async () => {
    executeSpy.mockRejectedValueOnce(new DomainError('Chưa qua thời gian cách ly'))
    const useCase = new DecideProposalUseCase(repo, loaders, executeSpy)

    const outcome = await useCase.execute({
      proposalId: proposal.id, tenant: officerTenant, userName: 'Cán bộ', decision: 'approve', channel: 'web',
    })

    expect(outcome).toEqual({ outcome: 'failed', error: 'Chưa qua thời gian cách ly' })
    expect(repo.markFailed).toHaveBeenCalledWith(officerTenant.htxCode, proposal.id, 'Chưa qua thời gian cách ly', expect.objectContaining({ actorId: 'off-1' }), 'execution_domain_error')
  })

  test('answers already decided, not stale, when another decision got there first', async () => {
    loaders.journal_entries.mockResolvedValueOnce(journalEntryValues(makeEntry({ status: 'APPROVED' })))
    repo.markStale.mockResolvedValueOnce(false)
    const useCase = new DecideProposalUseCase(repo, loaders, executeSpy)

    const outcome = await useCase.execute({
      proposalId: proposal.id, tenant: officerTenant, userName: 'Cán bộ', decision: 'approve', channel: 'web',
    })

    expect(outcome.outcome).toBe('already_decided')
    expect(executeSpy).not.toHaveBeenCalled()
  })

  test('still answers executed when recording the execution fails, and logs it', async () => {
    const sleeps: number[] = []
    repo.markExecuted.mockRejectedValueOnce(new Error('connection reset'))
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    const useCase = withSleep(repo, loaders, executeSpy, sleeps)

    const outcome = await useCase.execute({
      proposalId: proposal.id,
      tenant: officerTenant,
      userName: 'Cán bộ',
      decision: 'approve',
      channel: 'web',
    })

    expect(executeSpy).toHaveBeenCalledTimes(1)
    expect(outcome.outcome).toBe('executed')
    expect(repo.markFailed).not.toHaveBeenCalled()
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('could not record execution'), proposal.id, expect.any(Error))
    errorSpy.mockRestore()
  })

  const approve = (useCase: DecideProposalUseCase) =>
    useCase.execute({ proposalId: proposal.id, tenant: officerTenant, userName: 'Cán bộ', decision: 'approve', channel: 'web' })

  test('a markExecuted error is retried and never answers failed', async () => {
    const sleeps: number[] = []
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    repo.markExecuted.mockRejectedValueOnce(new Error('blip 1')).mockRejectedValueOnce(new Error('blip 2'))

    const outcome = await approve(withSleep(repo, loaders, executeSpy, sleeps))

    expect(outcome.outcome).toBe('executed')
    expect(repo.markExecuted).toHaveBeenCalledTimes(3)
    expect(repo.markExecuted).toHaveBeenNthCalledWith(3, officerTenant.htxCode, proposal.id, expect.anything(), expect.anything())
    expect(sleeps).toEqual([250, 1000])
    expect(repo.markBookkeepingPending).not.toHaveBeenCalled()
    expect(repo.markFailed).not.toHaveBeenCalled()
    expect(executeSpy).toHaveBeenCalledTimes(1)
    errorSpy.mockRestore()
  })

  test('after three failures the row is marked bookkeeping_pending', async () => {
    const sleeps: number[] = []
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    const logSpy = jest.spyOn(logger, 'error').mockImplementation(() => undefined)
    repo.markExecuted.mockRejectedValue(new Error('database down'))

    const outcome = await approve(withSleep(repo, loaders, executeSpy, sleeps))
    // The log line names ids only: no payload, no result.
    expect(logSpy).toHaveBeenCalledWith('agent.proposal.bookkeeping_lost', { proposalId: proposal.id, correlationId: proposal.correlationId })
    logSpy.mockRestore()

    expect(outcome).toMatchObject({ outcome: 'executed' })
    expect(repo.markExecuted).toHaveBeenCalledTimes(3)
    expect(repo.markBookkeepingPending).toHaveBeenCalledTimes(1)
    expect(repo.markBookkeepingPending).toHaveBeenCalledWith(officerTenant.htxCode, proposal.id, (outcome as { result: unknown }).result)
    expect(repo.markFailed).not.toHaveBeenCalled()
    // Only the record was retried: the action ran once through all three tries.
    expect(executeSpy).toHaveBeenCalledTimes(1)
    errorSpy.mockRestore()
  })

  test('the action runs once even when markBookkeepingPending fails too', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    repo.markExecuted.mockRejectedValue(new Error('database down'))
    repo.markBookkeepingPending.mockRejectedValue(new Error('database down'))

    const outcome = await approve(withSleep(repo, loaders, executeSpy, []))

    expect(outcome.outcome).toBe('executed')
    expect(executeSpy).toHaveBeenCalledTimes(1)
    expect(repo.markFailed).not.toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  test('a second decision on a row left bookkeeping_pending never runs the action again', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    repo.markExecuted.mockRejectedValue(new Error('database down'))
    const useCase = withSleep(repo, loaders, executeSpy, [])
    await approve(useCase)
    // The row stays `approved` until a read settles it, so the claim of any later decision finds nothing to claim.
    expect((await approve(useCase)).outcome).toBe('already_decided')
    expect(executeSpy).toHaveBeenCalledTimes(1)
    errorSpy.mockRestore()
  })

  test('a markExecuted that changed no row is logged with the ids only', async () => {
    const logSpy = jest.spyOn(logger, 'error').mockImplementation(() => undefined)
    repo.markExecuted.mockResolvedValueOnce(false)

    const outcome = await approve(withSleep(repo, loaders, executeSpy, []))

    expect(outcome.outcome).toBe('executed')
    expect(repo.markExecuted).toHaveBeenCalledTimes(1)
    expect(repo.markBookkeepingPending).not.toHaveBeenCalled()
    expect(logSpy).toHaveBeenCalledTimes(1)
    // The cooperative code and the proposal id, nothing else: no payload, no result, no note.
    expect(logSpy).toHaveBeenCalledWith('agent.proposal.execution_record_matched_no_row', { htxCode: officerTenant.htxCode, proposalId: proposal.id })
    logSpy.mockRestore()
  })

  test('a domain error is execution_domain_error', async () => {
    executeSpy.mockRejectedValueOnce(new DomainError('Chưa qua thời gian cách ly'))
    const sleeps: number[] = []

    expect((await approve(withSleep(repo, loaders, executeSpy, sleeps))).outcome).toBe('failed')

    expect(repo.markFailed).toHaveBeenCalledWith(officerTenant.htxCode, proposal.id, 'Chưa qua thời gian cách ly', expect.anything(), 'execution_domain_error')
    expect(repo.markExecuted).not.toHaveBeenCalled()
    expect(sleeps).toEqual([])
  })
})

describe('DecideProposalUseCase money policy', () => {
  const kind = 'app.ledger.settlement.issue'
  const accountant: Tenant = { userId: 'acc-1', role: 'accountant', htxCode: 'TC', htxProfileId: 'htx-tc' }
  const moneyDef = {
    kind, titleVi: 'Phát hành quyết toán', risk: 'low', money: true, foodSafety: false, approverRoles: ['accountant', 'manager'], origins: ['agent', 'user'],
    editableFields: ['fee_vnd'], payloadSchema: z.object({ fee_vnd: z.number().optional() }), isStale: async () => false, subjects: () => [],
  }
  const money = (over: Partial<Proposal> = {}): Proposal => makeProposal(makeEntry(), { kind, payload: { fee_vnd: 100 }, risk: 'low', ...over })
  const repoFor = (p: Proposal) => ({
    findById: jest.fn(async () => p), claim: jest.fn(async () => ({ ...p, status: 'approved' as const })), markRejected: jest.fn(), markStale: jest.fn(),
    markExpired: jest.fn(), markExecuted: jest.fn(async () => true), markBookkeepingPending: jest.fn(async () => true), markFailed: jest.fn(),
  })
  beforeEach(() => {
    jest.spyOn(appActionCatalog, 'ensure').mockResolvedValue(undefined)
    jest.spyOn(appActionCatalog, 'find').mockReturnValue(moneyDef as never)
  })
  afterEach(() => jest.restoreAllMocks())

  test('the sender of a low-risk money draft may not approve it, and the proposal stays open', async () => {
    const p = money({ origin: 'user', requestedBy: 'acc-1', requestedByName: 'Kế toán', requestedByRole: 'accountant' })
    const repo = repoFor(p)
    const outcome = await new DecideProposalUseCase(repo as never, undefined, jest.fn(), undefined, undefined, async () => ({ ok: true, reasonVi: '' })).execute({
      proposalId: p.id, tenant: accountant, userName: 'Kế toán', decision: 'approve', channel: 'web', editedPayload: { fee_vnd: 200 },
    })
    expect(outcome).toEqual({ outcome: 'self_approval' })
    expect(repo.claim).not.toHaveBeenCalled()
  })

  test('approving money records the full verdicts with their reasons for the audit', async () => {
    const p = money()
    const repo = repoFor(p)
    const outcome = await new DecideProposalUseCase(repo as never, undefined, jest.fn(async () => ({})), undefined, undefined, async () => ({ ok: true, reasonVi: '' })).execute({
      proposalId: p.id, tenant: accountant, userName: 'Kế toán', decision: 'approve', channel: 'web', editedPayload: { fee_vnd: 200 },
    })
    expect(outcome.outcome).toBe('executed')
    const record = (repo.claim.mock.calls[0] as unknown[])[2] as { role: string; editedPayload: unknown; policy: { digest: string; verdicts: { rule: string; outcome: string; reason_vi: string }[] } }
    expect(record.role).toBe('accountant')
    expect(record.editedPayload).toEqual({ fee_vnd: 200 })
    expect(record.policy.verdicts).toEqual(expect.arrayContaining([expect.objectContaining({ rule: 'money', outcome: 'require_human', reason_vi: expect.any(String) })]))
    expect(record.policy.digest).toMatch(/^[0-9a-f]{64}$/)
  })

  test('a non-money approval keeps the short audit (rules and digest only)', async () => {
    jest.spyOn(appActionCatalog, 'find').mockReturnValue({ ...moneyDef, money: false } as never)
    const p = money()
    const repo = repoFor(p)
    await new DecideProposalUseCase(repo as never, undefined, jest.fn(async () => ({})), undefined, undefined, async () => ({ ok: true, reasonVi: '' })).execute({
      proposalId: p.id, tenant: accountant, userName: 'Kế toán', decision: 'approve', channel: 'web',
    })
    const record = (repo.claim.mock.calls[0] as unknown[])[2] as { policy: Record<string, unknown> }
    expect(record.policy).not.toHaveProperty('verdicts')
  })
})
