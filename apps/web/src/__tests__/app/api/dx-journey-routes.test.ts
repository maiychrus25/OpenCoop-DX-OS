/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { GET as overview } from '@/app/api/dx-journey/route'
import { GET as choices } from '@/app/api/dx-journey/choices/route'
import { POST as record } from '@/app/api/dx-journey/records/route'
import { ConflictError, PolicyCheckUnavailableError, UnprocessableError } from '@/domain/errors'
import { requireTenant } from '@/lib/api/tenant'

const svc = { overview: jest.fn(), record: jest.fn(), choices: jest.fn() }
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/application/dx-journey/dx-journey-services', () => ({ dxJourney: () => svc }))

const TASK = '3f2b1c2e-8a5d-4c1b-9d57-0c8e8b0a1f11'
const none = { params: Promise.resolve({}) }
const get = () => new Request('http://web/api/dx-journey')
const post = (body?: unknown) => new Request('http://web/api/dx-journey/records', { method: 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
const as = (role: string) => (requireTenant as jest.Mock).mockResolvedValue({ userId: 'u1', role, htxCode: 'TC', htxProfileId: 'p1' })

const PAIN = {
  stage: 'pain', painVi: 'Chốt kỳ chậm', metricNameVi: 'Số ngày', metricUnit: 'ngày', metricWindowDays: 30, metricSourceVi: 'Sổ kế toán',
  baselineValue: 12, dataStatus: 'real', stopCriteriaVi: 'Dừng nếu không giảm', sponsorUserId: 'u2',
}
const QUICK_WIN = { stage: 'quick_win', ownerUserId: 'u1', goalKey: 'journal_on_time_rate', nextActionTaskId: TASK }
const REVIEW = { stage: 'review', afterValue: 8, dataStatus: 'real', decision: 'hold', decisionNoteVi: 'Giữ nguyên' }
const BODIES: Record<string, unknown> = { assessment: { stage: 'assessment' }, pain: PAIN, quick_win: QUICK_WIN, review: REVIEW }

beforeEach(() => {
  jest.resetAllMocks()
  process.env.DXOS_DX_JOURNEY = '1'
  as('manager')
  svc.overview.mockResolvedValue({ cycleNo: null })
  svc.record.mockResolvedValue({ id: 'r1' })
})
afterAll(() => {
  delete process.env.DXOS_DX_JOURNEY
})

const routes: [string, () => Promise<Response>][] = [
  ['GET /api/dx-journey', () => overview(get(), none)],
  ['GET /api/dx-journey/choices', () => choices(new Request('http://web/api/dx-journey/choices'), none)],
  ['POST /api/dx-journey/records', () => record(post(PAIN), none)],
]

describe.each(routes)('%s', (_name, call) => {
  it.each([[undefined], ['0'], ['']])('answers 404 with the switch %j, before the session or the service is touched', async (value) => {
    if (value === undefined) delete process.env.DXOS_DX_JOURNEY
    else process.env.DXOS_DX_JOURNEY = value
    expect((await call()).status).toBe(404)
    expect(requireTenant).not.toHaveBeenCalled()
    expect(svc.overview).not.toHaveBeenCalled()
    expect(svc.record).not.toHaveBeenCalled()
    expect(svc.choices).not.toHaveBeenCalled()
  })
})

describe('GET /api/dx-journey', () => {
  it('refuses a farmer with 403', async () => {
    as('farmer')
    expect((await overview(get(), none)).status).toBe(403)
    expect(svc.overview).not.toHaveBeenCalled()
  })
  it.each(['manager', 'officer', 'accountant'])('lets %s in, with the cooperative and user taken from the session', async (role) => {
    as(role)
    const res = await overview(get(), none)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: { cycleNo: null } })
    expect(svc.overview).toHaveBeenCalledWith({ htxCode: 'TC', htxProfileId: 'p1', userId: 'u1' })
  })
})

describe('POST /api/dx-journey/records', () => {
  it.each(['officer', 'accountant', 'farmer'])('refuses %s with 403 before the body is read', async (role) => {
    as(role)
    expect((await record(post({ nonsense: true }), none)).status).toBe(403)
    expect(svc.record).not.toHaveBeenCalled()
  })

  it.each(Object.keys(BODIES))('records a %s for the manager and answers 201 with the record', async (stage) => {
    const res = await record(post(BODIES[stage]), none)
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ data: { id: 'r1' } })
    expect(svc.record).toHaveBeenCalledWith({ htxCode: 'TC', htxProfileId: 'p1', userId: 'u1' }, expect.objectContaining({ stage }))
  })

  it('trims texts and fills an absent backup with null', async () => {
    await record(post({ ...QUICK_WIN }), none)
    expect(svc.record.mock.calls[0][1]).toEqual({ ...QUICK_WIN, backupUserId: null })
    await record(post({ ...PAIN, painVi: '  Chốt kỳ chậm  ' }), none)
    expect(svc.record.mock.calls[1][1].painVi).toBe('Chốt kỳ chậm')
  })

  const bad: [string, unknown][] = [
    ['an unknown stage', { stage: 'growth' }],
    ['no stage', {}],
    ['no body', undefined],
    ['a field of another stage on an assessment', { stage: 'assessment', ownerUserId: 'u1' }],
    ['a cooperative named in the body', { ...QUICK_WIN, htxCode: 'OTHER' }],
    ['a decision on a pain', { ...PAIN, decision: 'hold' }],
    ['a second owner as a list', { ...QUICK_WIN, ownerUserId: ['u1', 'u2'] }],
    ['a second goal as a list', { ...QUICK_WIN, goalKey: ['journal_on_time_rate', 'yield_kg'] }],
    ['a second task as a list', { ...QUICK_WIN, nextActionTaskId: [TASK, TASK] }],
    ['an extra owner field', { ...QUICK_WIN, ownerUserIds: ['u2'] }],
    ['a task id that is not a uuid', { ...QUICK_WIN, nextActionTaskId: 'abc' }],
    ['a goal key of the wrong shape', { ...QUICK_WIN, goalKey: 'Not A Key' }],
    ['a pain text of 301 characters', { ...PAIN, painVi: 'a'.repeat(301) }],
    ['an empty metric name', { ...PAIN, metricNameVi: '   ' }],
    ['a unit of 21 characters', { ...PAIN, metricUnit: 'a'.repeat(21) }],
    ['a window of 367 days', { ...PAIN, metricWindowDays: 367 }],
    ['a window of 0 days', { ...PAIN, metricWindowDays: 0 }],
    ['a baseline as a string', { ...PAIN, baselineValue: '12' }],
    ['no baseline field', { ...PAIN, baselineValue: undefined }],
    ['an unknown data status', { ...PAIN, dataStatus: 'guess' }],
    ['an unknown decision', { ...REVIEW, decision: 'expand' }],
    ['a decision note of 301 characters', { ...REVIEW, decisionNoteVi: 'a'.repeat(301) }],
  ]
  it.each(bad)('answers 400 for %s and never reaches the service', async (_label, body) => {
    expect((await record(post(body), none)).status).toBe(400)
    expect(svc.record).not.toHaveBeenCalled()
  })

  it('answers 422 with the sentence of the rule that refuses', async () => {
    svc.record.mockRejectedValue(new UnprocessableError('ASSESSMENT_REQUIRED', 'Chưa có bản tự đánh giá HPDI-Mini còn mới.'))
    const res = await record(post(BODIES.assessment), none)
    expect(res.status).toBe(422)
    expect(await res.json()).toMatchObject({ error: { code: 'ASSESSMENT_REQUIRED', message: 'Chưa có bản tự đánh giá HPDI-Mini còn mới.' } })
  })

  it.each([
    'ASSESSMENT_REQUIRED', 'JOURNEY_STAGE_NOT_ALLOWED', 'MEASURE_INCONSISTENT', 'SPONSOR_NOT_ELIGIBLE', 'OWNER_NOT_ELIGIBLE', 'BACKUP_NOT_ELIGIBLE',
    'BACKUP_IS_OWNER', 'GOAL_NOT_ADOPTED', 'NEXT_ACTION_INVALID', 'NEXT_ACTION_NOT_DONE', 'GROWTH_GATE_CLOSED',
  ])('answers 422 %s with its own code and sentence', async (refusal) => {
    svc.record.mockRejectedValue(new UnprocessableError(refusal, `Câu giải thích ${refusal}`))
    const res = await record(post(BODIES.assessment), none)
    expect(res.status).toBe(422)
    expect(await res.json()).toMatchObject({ error: { code: refusal, message: `Câu giải thích ${refusal}` } })
  })

  it('answers 409 with a plain sentence when two people post at the same moment', async () => {
    svc.record.mockRejectedValue(new ConflictError('JOURNEY_CONFLICT', 'Có người vừa ghi một bước khác.'))
    const res = await record(post(BODIES.assessment), none)
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ error: { code: 'JOURNEY_CONFLICT', message: 'Có người vừa ghi một bước khác.' } })
  })
})

describe('GET /api/dx-journey/choices', () => {
  const ask = (query = '') => choices(new Request(`http://web/api/dx-journey/choices${query}`), none)
  const ANSWER = { people: [{ userId: 'u1', name: null, role: 'manager' }], goals: null, tasks: [], tasksPartial: false }

  it.each(['officer', 'accountant', 'farmer'])('refuses %s with 403 and loads nothing', async (role) => {
    as(role)
    expect((await ask()).status).toBe(403)
    expect(svc.choices).not.toHaveBeenCalled()
  })

  it.each([['?x=1'], ['?htxCode=OTHER'], ['?goalKey=a&goalKey=b']])('answers 400 for the query %s and loads nothing', async (query) => {
    expect((await ask(query)).status).toBe(400)
    expect(svc.choices).not.toHaveBeenCalled()
  })

  it('answers 200 with the lists for the manager, the cooperative and person taken from the session', async () => {
    svc.choices.mockResolvedValue(ANSWER)
    const res = await ask()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: ANSWER })
    expect(svc.choices).toHaveBeenCalledWith({ htxCode: 'TC', htxProfileId: 'p1', userId: 'u1' })
  })

  it('passes goals null and a null name through as they come', async () => {
    svc.choices.mockResolvedValue(ANSWER)
    const body = await (await ask()).json()
    expect(body.data.goals).toBeNull()
    expect(body.data.people[0].name).toBeNull()
  })

  it('answers 503 when the directory cannot be asked, as the write does', async () => {
    svc.choices.mockRejectedValue(new PolicyCheckUnavailableError())
    expect((await ask()).status).toBe(503)
  })
})
