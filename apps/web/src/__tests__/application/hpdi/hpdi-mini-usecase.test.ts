// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { HpdiMiniAssessmentUseCase } from '@/application/hpdi/HpdiMiniAssessmentUseCase'
import { logger } from '@/lib/logger'
import { loadHpdiMiniCard } from '@/lib/board/hpdi-mini-data'
import type { AssessmentRow, HpdiMiniAssessmentRepository, SnapshotRow } from '@/domain/hpdi/ports/HpdiMiniAssessmentRepository'
import { computeHpdiFormula } from '@/domain/hpdi/hpdi-mini'

jest.mock('@/domain/hpdi/hpdi-mini', () => ({ ...jest.requireActual('@/domain/hpdi/hpdi-mini'), computeHpdiFormula: jest.fn() }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))
const mockRepo = { value: null as unknown }
jest.mock('@/infrastructure/db/hpdi/PrismaHpdiMiniAssessmentRepository', () => ({ PrismaHpdiMiniAssessmentRepository: jest.fn(() => mockRepo.value) }))

const NOW = new Date('2026-12-04T03:00:00Z')
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000)

const snapshot = (over: Partial<SnapshotRow> = {}): SnapshotRow => ({
  id: 's1', htxProfileId: 'htx', assessmentId: 'a1', miniMethodId: 'hpdi-mini@1.0.0', formulaMethodId: 'hpdi-formula@1.0.0', roundingPolicy: 'half_up_1dp_h_residual', isOfficial: false,
  pTenths: 200, dTenths: 100, iTenths: 100, hTenths: 600, level: 2, answers: { P: 20, D: 10, I: 10 },
  responses: { u1: { userId: 'u1', role: 'manager', answers: { P: 20, D: 10, I: 10 }, answeredAt: '2026-12-03T00:00:00.000Z' }, u2: { userId: 'u2', role: 'officer', answers: { P: 10, D: 10, I: 10 }, answeredAt: '2026-12-03T01:00:00.000Z' } },
  respondentCount: 2, inputHash: 'a'.repeat(64), dataStatus: 'synthetic', assessedAt: daysAgo(1), publishedBy: 'u1', supersedesId: null, createdAt: daysAgo(1), ...over,
})

const repo = (over: Partial<HpdiMiniAssessmentRepository> = {}): HpdiMiniAssessmentRepository => ({
  findCollecting: jest.fn().mockResolvedValue(null),
  startCollecting: jest.fn(),
  putResponse: jest.fn(),
  publish: jest.fn(),
  latestSnapshot: jest.fn().mockResolvedValue(null),
  snapshotById: jest.fn(),
  ...over,
})
const manager = { htxProfileId: 'htx', userId: 'u1', role: 'manager' as const }

describe('HPDI-Mini use case', () => {
  it('20/10/10 -> H60 level 2, label, isOfficialScore false, radar radii', async () => {
    const state = await new HpdiMiniAssessmentUseCase(repo({ latestSnapshot: jest.fn().mockResolvedValue(snapshot()) }), () => NOW).getState(manager)
    expect(state.latest).toMatchObject({
      scores: { H: 60, P: 20, D: 10, I: 10 }, level: 2, labelVi: 'Mức HPDI-Mini (tự đánh giá)', isOfficialScore: false, freshness: 'fresh', dataStatus: 'synthetic',
      radar: { axisMax: { H: 100, P: 30, D: 30, I: 30 }, radii: { H: 0.6, P: 20 / 30, D: 10 / 30, I: 10 / 30 } },
      source: { respondentRoles: ['manager', 'officer'], respondentCount: 2 }, coverage: { answeredRoles: 2, expectedRoles: 3 },
    })
  })

  it('assessed 91 days ago -> stale, insufficient_evidence, scores/level/radar null', async () => {
    const state = await new HpdiMiniAssessmentUseCase(repo({ latestSnapshot: jest.fn().mockResolvedValue(snapshot({ assessedAt: daysAgo(91) })) }), () => NOW).getState(manager)
    expect(state.latest).toMatchObject({ freshness: 'stale', dataStatus: 'insufficient_evidence', scores: null, level: null, radar: null })
  })

  it('no snapshot -> latest null (never H100)', async () => {
    const state = await new HpdiMiniAssessmentUseCase(repo(), () => NOW).getState(manager)
    expect(state.latest).toBeNull()
    expect(state).toMatchObject({ canStart: true, canSubmit: false, canExport: false })
  })

  it('repository error -> loader null, not "Chưa đánh giá"', async () => {
    mockRepo.value = repo({ findCollecting: jest.fn().mockRejectedValue(new Error('db down')) })
    await expect(loadHpdiMiniCard('htx', 'u1', 'manager', NOW)).resolves.toBeNull()
    expect(logger.error).toHaveBeenCalledWith('HPDI-Mini card failed to load', { error: expect.any(Error) })
    mockRepo.value = repo()
    await expect(loadHpdiMiniCard('htx', 'u1', 'manager', NOW)).resolves.toMatchObject({ latest: null, canStart: true })
  })

  it('0/0/0 snapshot -> H100 level 1 shown as a real self-assessment (observed zero is not no data)', async () => {
    const zero = snapshot({ pTenths: 0, dTenths: 0, iTenths: 0, hTenths: 1000, level: 1, answers: { P: 0, D: 0, I: 0 } })
    const state = await new HpdiMiniAssessmentUseCase(repo({ latestSnapshot: jest.fn().mockResolvedValue(zero) }), () => NOW).getState(manager)
    expect(state.latest).toMatchObject({ scores: { H: 100, P: 0, D: 0, I: 0 }, level: 1, freshness: 'fresh' })
  })

  it('full.available is false and computeHpdiFormula is never called', async () => {
    const useCase = new HpdiMiniAssessmentUseCase(repo({ latestSnapshot: jest.fn().mockResolvedValue(snapshot()), publish: jest.fn().mockResolvedValue(snapshot()) }), () => NOW)
    const state = await useCase.getState(manager)
    await useCase.submit(manager, 'a1', { P: 20, D: 10, I: 10 }, 1)
    expect(state.full).toMatchObject({ available: false, catalogMethodId: 'dti-axis-agri@0.1.0' })
    expect(computeHpdiFormula).not.toHaveBeenCalled()
  })

  it('submit stores the manager answers, the hash, and passes no responses of its own', async () => {
    const publish = jest.fn().mockResolvedValue(snapshot())
    await new HpdiMiniAssessmentUseCase(repo({ publish }), () => NOW).submit(manager, 'a1', { P: 20, D: 10, I: 10 }, 3)
    const [htx, id, version, stored] = publish.mock.calls[0]
    expect([htx, id, version]).toEqual(['htx', 'a1', 3])
    expect(stored).toMatchObject({ pTenths: 200, dTenths: 100, iTenths: 100, hTenths: 600, level: 2, dataStatus: 'synthetic', publishedBy: 'u1', assessedAt: NOW })
    expect(stored.inputHash).toMatch(/^[0-9a-f]{64}$/)
    expect(stored).not.toHaveProperty('responses')
  })

  it('a submit against the collecting assessment with one stored response publishes it', async () => {
    const withOne: AssessmentRow = {
      id: 'a1', htxProfileId: 'htx', status: 'collecting', rowVersion: 4, createdBy: 'u1', createdAt: daysAgo(1), updatedAt: daysAgo(1), publishedAt: null,
      responses: { u2: snapshot().responses.u2 },
    }
    const publish = jest.fn().mockResolvedValue(snapshot())
    const useCase = new HpdiMiniAssessmentUseCase(repo({ findCollecting: jest.fn().mockResolvedValue(withOne), publish }), () => NOW)
    await expect(useCase.submit(manager, 'a1', { P: 30, D: 20, I: 10 }, 4)).resolves.toMatchObject({ methodId: 'hpdi-mini@1.0.0' })
    expect(publish).toHaveBeenCalledTimes(1)
    expect(publish.mock.calls[0].slice(0, 3)).toEqual(['htx', 'a1', 4])
    expect(publish.mock.calls[0][3]).toMatchObject({ answers: { P: 30, D: 20, I: 10 }, hTenths: 400, level: 3 })
  })

  it('submit while no response is stored -> 409 ASSESSMENT_NO_RESPONSE and publishes nothing', async () => {
    const empty: AssessmentRow = { id: 'a1', htxProfileId: 'htx', status: 'collecting', rowVersion: 1, createdBy: 'u1', createdAt: daysAgo(1), updatedAt: daysAgo(1), publishedAt: null, responses: {} }
    const publish = jest.fn()
    const useCase = new HpdiMiniAssessmentUseCase(repo({ findCollecting: jest.fn().mockResolvedValue(empty), publish }), () => NOW)
    await expect(useCase.submit(manager, 'a1', { P: 20, D: 10, I: 10 }, 1)).rejects.toMatchObject({ code: 'ASSESSMENT_NO_RESPONSE' })
    expect(publish).not.toHaveBeenCalled()
  })

  it('maps repository outcomes to errors', async () => {
    const answers = { P: 20, D: 10, I: 10 } as const
    const run = (value: string) => new HpdiMiniAssessmentUseCase(repo({ publish: jest.fn().mockResolvedValue(value) }), () => NOW).submit(manager, 'a1', answers, 1)
    await expect(run('stale_row_version')).rejects.toMatchObject({ code: 'STALE_ROW_VERSION' })
    await expect(run('closed')).rejects.toMatchObject({ code: 'ASSESSMENT_CLOSED' })
    await expect(run('not_found')).rejects.toMatchObject({ name: 'NotFoundError' })
  })

  it('the draft hides other answers from an officer and carries no user id for the manager', async () => {
    const collecting: AssessmentRow = {
      id: 'a1', htxProfileId: 'htx', status: 'collecting', rowVersion: 3, createdBy: 'u1', createdAt: daysAgo(1), updatedAt: daysAgo(1), publishedAt: null,
      responses: snapshot().responses,
    }
    const useCase = new HpdiMiniAssessmentUseCase(repo({ findCollecting: jest.fn().mockResolvedValue(collecting) }), () => NOW)
    const asOfficer = (await useCase.getState({ htxProfileId: 'htx', userId: 'u2', role: 'officer' })).draft!
    expect(asOfficer).not.toHaveProperty('responses')
    expect(asOfficer).not.toHaveProperty('disagreement')
    expect(asOfficer.myAnswers).toEqual({ P: 10, D: 10, I: 10 })
    const asManager = (await useCase.getState(manager)).draft!
    expect(asManager.disagreement).toEqual({ P: 10, D: 0, I: 0 })
    expect(asManager.responses).toHaveLength(2)
    expect(JSON.stringify(asManager)).not.toMatch(/"u1"|"u2"|userId/)
  })
})
