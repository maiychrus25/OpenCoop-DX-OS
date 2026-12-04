/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { POST } from '@/app/api/anomaly/drilldown/actions/route'
import { UnprocessableError } from '@/domain/errors'
import { requireTenant } from '@/lib/api/tenant'

const useCase = { execute: jest.fn() }
jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/application/anomaly/verify-task-services', () => ({ verifyTask: () => useCase }))

const NOW = new Date('2026-12-05T05:00:00Z')
const BODY = { signal: 'ticket.void_rate', from: '2026-11-20', to: '2026-12-03', assignee_ref: 'user:acc1', due_date: '2026-12-10' }
const send = (body?: unknown) => POST(new Request('http://x/api/anomaly/drilldown/actions', { method: 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), {})
const signIn = (role: string) => (requireTenant as jest.Mock).mockResolvedValue({ userId: `${role}-1`, role, htxCode: 'TC', htxProfileId: 'htx-tc', userName: 'Lan' })
const RESULT = { created: true, hypothesisId: 'ticket.void_rate:2026-11-20..2026-12-03', proposal: { id: 'prop-1', status: 'executed' }, task: { id: 'task-1', status: 'open' } }
const before = process.env.DXOS_ANOMALY_DRILLDOWN

beforeEach(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate'] })
  jest.clearAllMocks()
  process.env.DXOS_ANOMALY_DRILLDOWN = '1'
  signIn('manager')
  useCase.execute.mockResolvedValue(RESULT)
})
afterEach(() => jest.useRealTimers())
afterAll(() => {
  if (before === undefined) delete process.env.DXOS_ANOMALY_DRILLDOWN
  else process.env.DXOS_ANOMALY_DRILLDOWN = before
})

describe('POST /api/anomaly/drilldown/actions', () => {
  it.each(['unset', '0', 'false', ''])('404 with the switch off, before the session and before the body is read (switch %p)', async (value) => {
    if (value === 'unset') delete process.env.DXOS_ANOMALY_DRILLDOWN
    else process.env.DXOS_ANOMALY_DRILLDOWN = value
    expect((await send(BODY)).status).toBe(404)
    expect(requireTenant).not.toHaveBeenCalled()
    expect(useCase.execute).not.toHaveBeenCalled()
  })

  it.each(['officer', 'accountant', 'farmer'])('403 for %s before the body is parsed: not even a bad body is looked at', async (role) => {
    signIn(role)
    const request = new Request('http://x/api/anomaly/drilldown/actions', { method: 'POST', body: JSON.stringify({ nonsense: true }) })
    const json = jest.spyOn(request, 'json')
    expect((await POST(request, {})).status).toBe(403)
    expect(json).not.toHaveBeenCalled()
    expect((await send(BODY)).status).toBe(403)
    expect(useCase.execute).not.toHaveBeenCalled()
  })

  it('201 with the hypothesis, the proposal and the task when this request made it; the cooperative and the person come from the session', async () => {
    const res = await send(BODY)
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ data: { hypothesis_id: RESULT.hypothesisId, proposal: { id: 'prop-1', status: 'executed' }, task: { id: 'task-1', status: 'open' } } })
    const [tenant, body] = useCase.execute.mock.calls[0]
    expect(tenant).toMatchObject({ userId: 'manager-1', role: 'manager', htxCode: 'TC' })
    expect(body).toEqual(BODY)
  })

  it('200 with the same shape when the hypothesis already has one', async () => {
    useCase.execute.mockResolvedValue({ ...RESULT, created: false })
    const res = await send(BODY)
    expect(res.status).toBe(200)
    expect((await res.json()).data.task).toEqual({ id: 'task-1', status: 'open' })
  })

  it('200 with task null while only a proposal is waiting', async () => {
    useCase.execute.mockResolvedValue({ ...RESULT, created: false, proposal: { id: 'prop-1', status: 'proposed' }, task: null })
    expect((await (await send(BODY)).json()).data).toMatchObject({ proposal: { status: 'proposed' }, task: null })
  })

  it.each([
    ['an unknown key', { ...BODY, title_vi: 'x' }],
    ['the cooperative', { ...BODY, htx_code: 'OTHER' }],
    ['a missing signal', { ...BODY, signal: undefined }],
    ['an unknown signal', { ...BODY, signal: 'leaf.net_kg' }],
    ['a roster assignee', { ...BODY, assignee_ref: 'E1' }],
    ['a day that does not exist', { ...BODY, from: '2026-02-30' }],
    ['a due day in the past (Vietnam)', { ...BODY, due_date: '2026-12-04' }],
    ['a due day 61 days ahead', { ...BODY, due_date: '2027-02-04' }],
    ['no body', undefined],
  ])('400 for %s, with the error shape of the project and nothing made', async (_name, body) => {
    const res = await send(body)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatchObject({ code: 'VALIDATION_ERROR' })
    expect(useCase.execute).not.toHaveBeenCalled()
  })

  it('422 with a plain sentence when the evidence is thin', async () => {
    useCase.execute.mockRejectedValue(new UnprocessableError('ANOMALY_THIN_EVIDENCE', 'Chưa đủ dữ liệu để mở việc kiểm chứng cho kỳ này.'))
    const res = await send(BODY)
    expect(res.status).toBe(422)
    expect((await res.json()).error).toMatchObject({ code: 'ANOMALY_THIN_EVIDENCE', message: 'Chưa đủ dữ liệu để mở việc kiểm chứng cho kỳ này.' })
  })
})
