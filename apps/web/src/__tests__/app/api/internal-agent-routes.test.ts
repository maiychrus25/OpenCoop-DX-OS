/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { POST as postRun } from '@/app/api/internal/agent/runs/route'
import { PATCH as patchRun } from '@/app/api/internal/agent/runs/[id]/route'
import { POST as postProposal } from '@/app/api/internal/agent/proposals/route'
import { ForbiddenError, ValidationError } from '@/domain/errors'
import { requireAgentCaller } from '@/lib/api/internal-agent-auth'

const startRunMock = jest.fn()
const finishRunMock = jest.fn()
const existsForHtxMock = jest.fn()
const statusOfMock = jest.fn()
const alertMock = jest.fn()
const createProposalExecuteMock = jest.fn()

jest.mock('@/lib/api/internal-agent-auth', () => ({
  requireAgentCaller: jest.fn(),
}))

jest.mock('@/infrastructure/db/agent/PrismaAgentRunRepository', () => ({
  PrismaAgentRunRepository: jest.fn().mockImplementation(() => ({
    start: startRunMock,
    finish: finishRunMock,
    existsForHtx: existsForHtxMock,
    statusOf: statusOfMock,
  })),
}))

jest.mock('@/application/agent/agent-budget', () => ({ alertBudgetThresholds: (...a: unknown[]) => alertMock(...a) }))

jest.mock('@/application/agent/CreateProposalUseCase', () => ({
  CreateProposalUseCase: jest.fn().mockImplementation(() => ({
    execute: createProposalExecuteMock,
  })),
}))

jest.mock('@/infrastructure/db/agent/PrismaProposalRepository', () => ({
  PrismaProposalRepository: jest.fn(),
}))

const RUN_UUID = '00000000-0000-0000-0000-000000000010'
const PROP_UUID = '00000000-0000-0000-0000-000000000020'

describe('Internal agent API routes', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(requireAgentCaller as jest.Mock).mockResolvedValue({
      sub: 'sa-tc',
      azp: 'dxos-agent-tc',
      htxCode: 'TC',
      roles: ['agent'],
    })
    existsForHtxMock.mockResolvedValue(true)
  })

  test('POST /api/internal/agent/runs starts a run scoped to caller HTX and returns 201', async () => {
    startRunMock.mockResolvedValueOnce({ id: RUN_UUID })
    const res = await postRun(
      new Request('http://web/api/internal/agent/runs', {
        method: 'POST',
        body: JSON.stringify({
          htx_code: 'LB',
          agent: 'journal-review',
          trigger: 'schedule',
          provider: 'replay',
          model: 'replay-v1',
        }),
      }),
      undefined
    )
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ data: { id: RUN_UUID } })
    expect(startRunMock).toHaveBeenCalledWith(
      expect.objectContaining({
        htxCode: 'TC',
        agent: 'journal-review',
        trigger: 'schedule',
        provider: 'replay',
        model: 'replay-v1',
      })
    )
  })

  test('POST /api/internal/agent/runs accepts the assistant (A7) with trigger message', async () => {
    startRunMock.mockResolvedValueOnce({ id: RUN_UUID })
    const res = await postRun(
      new Request('http://web/api/internal/agent/runs', {
        method: 'POST',
        body: JSON.stringify({ agent: 'assistant', trigger: 'message', provider: 'ollama' }),
      }),
      undefined
    )
    expect(res.status).toBe(201)
    expect(startRunMock).toHaveBeenCalledWith(expect.objectContaining({ htxCode: 'TC', agent: 'assistant', trigger: 'message' }))
  })

  test('POST /api/internal/agent/runs accepts a mini-app agent (app:<id>), as the proposals route does (M9)', async () => {
    startRunMock.mockResolvedValueOnce({ id: RUN_UUID })
    const run = (agent: string) =>
      postRun(
        new Request('http://web/api/internal/agent/runs', {
          method: 'POST',
          body: JSON.stringify({ agent, trigger: 'schedule', provider: 'rules' }),
        }),
        undefined
      )
    expect((await run('app:tea-shop')).status).toBe(201)
    expect(startRunMock).toHaveBeenCalledWith(expect.objectContaining({ htxCode: 'TC', agent: 'app:tea-shop' }))
    expect((await run('app:Tea Shop')).status).toBe(400)
    expect((await run('tea-shop')).status).toBe(400)
  })

  test('POST /api/internal/agent/runs propagates 403 when gateway header fails and 400 on bad trigger', async () => {
    ;(requireAgentCaller as jest.Mock).mockRejectedValueOnce(new ForbiddenError('INTERNAL_GATEWAY_REQUIRED'))
    const denied = await postRun(new Request('http://web/api/internal/agent/runs', { method: 'POST' }), undefined)
    expect(denied.status).toBe(403)

    const bad = await postRun(
      new Request('http://web/api/internal/agent/runs', {
        method: 'POST',
        body: JSON.stringify({ agent: 'a1', trigger: 'cron' }),
      }),
      undefined
    )
    expect(bad.status).toBe(400)
  })

  test('PATCH /api/internal/agent/runs/[id] updates owned run and returns 404 for cross-HTX/missing run', async () => {
    finishRunMock.mockResolvedValueOnce('finished')
    const okRes = await patchRun(
      new Request(`http://web/api/internal/agent/runs/${RUN_UUID}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'ok', tokens_in: 100, tokens_out: 25, cost_estimate: 0 }),
      }),
      { params: { id: RUN_UUID } }
    )
    expect(okRes.status).toBe(200)
    expect(finishRunMock).toHaveBeenCalledWith(
      'TC',
      RUN_UUID,
      expect.objectContaining({ status: 'ok', tokensIn: 100, tokensOut: 25, costEstimate: 0 })
    )

    finishRunMock.mockResolvedValueOnce('not_found')
    const missingRes = await patchRun(
      new Request(`http://web/api/internal/agent/runs/${RUN_UUID}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'failed', error: 'boom' }),
      }),
      { params: { id: RUN_UUID } }
    )
    expect(missingRes.status).toBe(404)

    const invalidId = await patchRun(
      new Request('http://web/api/internal/agent/runs/not-a-uuid', {
        method: 'PATCH',
        body: JSON.stringify({ status: 'ok' }),
      }),
      { params: { id: 'not-a-uuid' } }
    )
    expect(invalidId.status).toBe(400)
  })

  const patchBody = (body: unknown) =>
    patchRun(new Request(`http://web/api/internal/agent/runs/${RUN_UUID}`, { method: 'PATCH', body: JSON.stringify(body) }), { params: { id: RUN_UUID } })

  // Red when: the route answers a repeated finish as a fresh one (alert, 200 with the new body status) instead of the stored status.
  // The "nothing changed in the table and no second audit event" half is proven on real Postgres (agent-budget-postgres, repeat finish).
  test('a repeated PATCH answers the stored status with idempotent true and queues no alert', async () => {
    finishRunMock.mockResolvedValueOnce('already_finished')
    statusOfMock.mockResolvedValueOnce('ok')
    const res = await patchBody({ status: 'failed', cost_estimate_usd: 9, external_calls: 3, error_category: 'bookkeeping_or_infra_error' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: { id: RUN_UUID, status: 'ok', idempotent: true } })
    expect(alertMock).not.toHaveBeenCalled()
    expect(finishRunMock).toHaveBeenCalledTimes(1) // one repository call; its 'already_finished' answer is the only thing the route acts on
  })

  // Red when: an `ok` finish that carries an error_category is refused (a refused finish would leave the run running).
  test('error_category on an ok finish is accepted, not a 400', async () => {
    finishRunMock.mockResolvedValueOnce('finished')
    expect((await patchBody({ status: 'ok', error_category: 'execution_domain_error' })).status).toBe(200)
  })

  // Red when: the route turns a null cost into 0 (or drops it) before the repository, so an unpriced model looks free.
  test('a null cost reaches the repository as null, never 0', async () => {
    finishRunMock.mockResolvedValueOnce('finished')
    const res = await patchBody({ status: 'ok', provider: 'openai', model: 'mystery', external_calls: 2, cost_estimate_usd: null })
    expect(res.status).toBe(200)
    const input = finishRunMock.mock.calls[0][2]
    expect(input.costEstimate).toBeNull()
    expect(input.externalCalls).toBe(2)
    expect(alertMock).not.toHaveBeenCalled()
  })

  // Red when: the error_category enum is loosened or the route stops passing it on.
  test('error_category must be one of the seven codes', async () => {
    expect((await patchBody({ status: 'failed', error_category: 'made_up' })).status).toBe(400)
    finishRunMock.mockResolvedValueOnce('finished')
    expect((await patchBody({ status: 'failed', error_category: 'provider_unavailable_or_timeout' })).status).toBe(200)
    expect(finishRunMock.mock.calls[0][2].errorCategory).toBe('provider_unavailable_or_timeout')
  })

  test('POST /api/internal/agent/proposals ignores body htx_code and handles 201, 200 deduped and 400 validation', async () => {
    const validBody = {
      htx_code: 'LB',
      run_id: RUN_UUID,
      agent: 'journal-review',
      kind: 'journal.approve',
      payload: { entry_ids: ['e1'] },
      reason_vi: 'Nhật ký hợp lệ',
      evidence: { rows: [{ table: 'journal_entries', id: 'e1', sha256: 'abc' }], sha256: 'root' },
      confidence: 0.92,
    }

    createProposalExecuteMock.mockResolvedValueOnce({ id: PROP_UUID })
    const created = await postProposal(
      new Request('http://web/api/internal/agent/proposals', {
        method: 'POST',
        body: JSON.stringify(validBody),
      }),
      undefined
    )
    expect(created.status).toBe(201)
    expect(await created.json()).toEqual({ data: { id: PROP_UUID, deduped: false } })
    expect(createProposalExecuteMock).toHaveBeenCalledWith(
      expect.objectContaining({
        htxCode: 'TC',
        origin: 'agent',
        kind: 'journal.approve',
      })
    )

    createProposalExecuteMock.mockResolvedValueOnce(null)
    const deduped = await postProposal(
      new Request('http://web/api/internal/agent/proposals', {
        method: 'POST',
        body: JSON.stringify(validBody),
      }),
      undefined
    )
    expect(deduped.status).toBe(200)
    expect(await deduped.json()).toEqual({ data: { id: null, deduped: true } })

    createProposalExecuteMock.mockRejectedValueOnce(new ValidationError('UNKNOWN_KIND'))
    const badKind = await postProposal(
      new Request('http://web/api/internal/agent/proposals', {
        method: 'POST',
        body: JSON.stringify(validBody),
      }),
      undefined
    )
    expect(badKind.status).toBe(400)

    existsForHtxMock.mockResolvedValueOnce(false)
    const foreignRun = await postProposal(
      new Request('http://web/api/internal/agent/proposals', {
        method: 'POST',
        body: JSON.stringify(validBody),
      }),
      undefined
    )
    expect(foreignRun.status).toBe(400)
  })

  describe('POST /api/internal/agent/proposals run rules', () => {
    const body = (extra: Record<string, unknown> = {}) => ({
      agent: 'bulletin',
      kind: 'bulletin.publish',
      payload: {},
      reason_vi: 'Bản tin',
      evidence: { rows: [], sha256: 'root' },
      ...extra,
    })
    const call = (b: unknown) => postProposal(new Request('http://web/api/internal/agent/proposals', { method: 'POST', body: JSON.stringify(b) }), undefined)

    test('run_id is required', async () => {
      const res = await call(body())
      expect(res.status).toBe(400)
      expect(createProposalExecuteMock).not.toHaveBeenCalled()
      expect(existsForHtxMock).not.toHaveBeenCalled()
    })

    test('a run of another agent is refused', async () => {
      existsForHtxMock.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
      const res = await call(body({ run_id: RUN_UUID }))
      expect(res.status).toBe(400)
      expect((await res.json()).error.message).toBe('RUN_AGENT_MISMATCH')
      expect(existsForHtxMock).toHaveBeenLastCalledWith('TC', RUN_UUID, 'bulletin')
      expect(createProposalExecuteMock).not.toHaveBeenCalled()
    })

    test('a run of another cooperative is still INVALID_RUN_ID', async () => {
      existsForHtxMock.mockResolvedValueOnce(false)
      const res = await call(body({ run_id: RUN_UUID }))
      expect((await res.json()).error.message).toBe('INVALID_RUN_ID')
    })

    test('a kind outside the allowlist answers 400 AGENT_KIND_NOT_ALLOWED and stores nothing', async () => {
      createProposalExecuteMock.mockRejectedValueOnce(new ValidationError('AGENT_KIND_NOT_ALLOWED'))
      const res = await call(body({ run_id: RUN_UUID, kind: 'miniapp.install' }))
      expect(res.status).toBe(400)
      expect((await res.json()).error.message).toBe('AGENT_KIND_NOT_ALLOWED')
    })
  })

  describe('POST /api/internal/agent/runs trace fields', () => {
    const call = (b: unknown) => postRun(new Request('http://web/api/internal/agent/runs', { method: 'POST', body: JSON.stringify(b) }), undefined)
    const EVENT_CORRELATION = '00000000-0000-4000-8000-0000000000c1'

    test('answers id and correlation_id, forwards the event ids, and sets the profile version from the registry', async () => {
      startRunMock.mockResolvedValueOnce({ id: RUN_UUID, correlationId: EVENT_CORRELATION })
      const res = await call({ agent: 'field-watch', trigger: 'event', correlation_id: EVENT_CORRELATION, source_event_id: 'evt-1', profile_version: 'field-watch@99' })
      expect(res.status).toBe(201)
      expect(await res.json()).toEqual({ data: { id: RUN_UUID, correlation_id: EVENT_CORRELATION } })
      expect(startRunMock).toHaveBeenCalledWith(
        expect.objectContaining({ htxCode: 'TC', correlationId: EVENT_CORRELATION, sourceEventId: 'evt-1', profileVersion: 'field-watch@1' })
      )
    })

    test('a run without ids lets the database give the correlation id', async () => {
      startRunMock.mockResolvedValueOnce({ id: RUN_UUID, correlationId: EVENT_CORRELATION })
      await call({ agent: 'bulletin', trigger: 'schedule' })
      expect(startRunMock).toHaveBeenCalledWith(expect.objectContaining({ correlationId: null, sourceEventId: null, profileVersion: 'bulletin@1' }))
    })

    test('a correlation_id that is not a uuid is refused', async () => {
      expect((await call({ agent: 'bulletin', trigger: 'schedule', correlation_id: 'abc' })).status).toBe(400)
      expect(startRunMock).not.toHaveBeenCalled()
    })

    test('an id the token cooperative does not carry answers 400 INVALID_CORRELATION_ID', async () => {
      // The repository refuses unknown and foreign ids alike (the Postgres suite compares them); here the route maps that refusal.
      startRunMock.mockRejectedValueOnce(new ValidationError('INVALID_CORRELATION_ID'))
      const res = await call({ agent: 'bulletin', trigger: 'event', correlation_id: EVENT_CORRELATION })
      expect(res.status).toBe(400)
      expect((await res.json()).error.message).toBe('INVALID_CORRELATION_ID')
      expect(startRunMock).toHaveBeenCalledWith(expect.objectContaining({ htxCode: 'TC' }))
    })
  })
})
