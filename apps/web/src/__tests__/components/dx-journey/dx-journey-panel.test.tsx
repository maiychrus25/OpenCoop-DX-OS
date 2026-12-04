// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import fs from 'fs'
import path from 'path'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import type { JourneyChoices, JourneyOverview, JourneyRecordView } from '@/application/dx-journey/DxJourneyService'
import { DxJourneyPanel } from '@/components/features/dx-journey/DxJourneyPanel'

const fetchJsonMock = jest.fn()
jest.mock('@/lib/api/fetch-json', () => ({
  fetchJson: (...args: unknown[]) => fetchJsonMock(...args),
  LOAD_FAILED_MESSAGE: 'Không thể tải dữ liệu. Vui lòng thử lại sau.',
}))
const fetchMock = jest.fn()
global.fetch = fetchMock as never

const WARNING_VI = 'Tự đánh giá nhanh — không phải DTI/HPDI thực chứng'
const FORBIDDEN = [/DTI/, /quốc gia/i, /chính thức/i, /vitality/i]
const GATE_REASONS = ['BASELINE_NOT_REAL', 'AFTER_NOT_REAL', 'P_EVIDENCE_NOT_VERIFIED', 'D_EVIDENCE_NOT_VERIFIED']
const TIME = '2026-12-01T03:00:00.000Z'
const SECTION_NAME = 'Hành trình của HTX'
const LOAD_FAILED = 'Không tải được hành trình. Vui lòng thử lại sau.'
const CHOICES_FAILED = 'Chưa lấy được danh sách để ghi bước này. Vui lòng thử lại.'

const gate = (o: Partial<JourneyOverview['gate']> = {}): JourneyOverview['gate'] => ({
  expansionAllowed: false,
  reasons: GATE_REASONS,
  remedy: 'strengthen_process',
  baselineStatus: 'insufficient_evidence',
  afterStatus: 'insufficient_evidence',
  evidence: { P: 'missing', D: 'missing' },
  ...o,
})

const overview = (o: Partial<JourneyOverview> = {}): JourneyOverview => ({
  cycleNo: null,
  stage: null,
  records: [],
  current: { owner: null, ownerName: null, backup: null, backupName: null, sponsor: null, sponsorName: null, goal: null, metric: null, nextAction: null },
  reviewDue: false,
  gate: gate(),
  blockers: [],
  earlier: { records: [], more: false },
  ...o,
})

const assessmentRecord = (o: Record<string, unknown> = {}): JourneyRecordView => ({
  id: 'r-a1', htxCode: 'HTX-A', cycleNo: 1, seq: 1, recordedAt: TIME, recordedBy: 'u-1', dataStatus: 'real', stage: 'assessment',
  assessmentSnapshotId: 's-1', formulaVersion: 'hpdi-formula@1.0.0', miniVersion: 'hpdi-mini@1.0.0',
  assessmentLabelVi: 'Mức HPDI-Mini (tự đánh giá)', warningVi: WARNING_VI, isOfficialScore: false, ...o,
} as JourneyRecordView)

const painRecord = (o: Record<string, unknown> = {}): JourneyRecordView => ({
  id: 'r-p1', htxCode: 'HTX-A', cycleNo: 1, seq: 2, recordedAt: TIME, recordedBy: 'u-1', dataStatus: 'insufficient_evidence', stage: 'pain',
  painVi: 'Sai lệch phiếu cân', metricNameVi: 'Tỷ lệ sai lệch', metricUnit: '%', metricWindowDays: 30, metricSourceVi: 'Sổ cân',
  baselineValue: null, stopCriteriaVi: 'Dừng nếu vẫn sai', sponsorUserId: 'u-2', ...o,
} as JourneyRecordView)

const reviewRecord = (o: Record<string, unknown> = {}): JourneyRecordView => ({
  id: 'r-r1', htxCode: 'HTX-A', cycleNo: 1, seq: 4, recordedAt: TIME, recordedBy: 'u-1', dataStatus: 'real', stage: 'review',
  afterValue: null, decision: 'hold', decisionNoteVi: 'Đo thêm một kỳ', decidedBy: 'u-1', ...o,
} as JourneyRecordView)

const CHOICES: JourneyChoices = {
  people: [
    { userId: 'u-2', name: 'Bình', role: 'officer' },
    { userId: 'u-1', name: 'An', role: 'manager' },
    { userId: 'u-3', name: 'Hương', role: 'accountant' },
  ],
  goals: [
    { key: 'harvest', labelVi: 'Thu hoạch đúng hạn' },
    { key: 'dry', labelVi: 'Phơi đúng cách' },
    { key: 'store', labelVi: 'Bảo quản kho' },
  ],
  tasks: [
    { id: 't-1', titleVi: 'Sửa cân', assigneeName: 'Bình', status: 'open', goalKey: 'harvest' },
    { id: 't-2', titleVi: 'Kiểm nhiệt', assigneeName: 'An', status: 'in_progress', goalKey: 'dry' },
  ],
  tasksPartial: false,
}

let current: JourneyOverview
let choices: JourneyChoices = CHOICES
let choicesFail = false
let journeyFail = false
const serve = async (url: string) => {
  if (url === '/api/dx-journey/choices') {
    if (choicesFail) throw new Error('x')
    return { data: choices }
  }
  if (journeyFail) throw new Error('x')
  return { data: current }
}
const respond = (status: number, body: unknown = {}) => ({ ok: status < 400, status, json: async () => body })
const pendingForever = () => new Promise<never>(() => undefined)

beforeEach(() => {
  jest.clearAllMocks()
  // A queued answer that a test did not use must not leak into the next test.
  fetchMock.mockReset()
  fetchJsonMock.mockReset()
  current = overview()
  choices = CHOICES
  choicesFail = false
  journeyFail = false
  fetchJsonMock.mockImplementation(serve)
})

/** The only text allowed to hold a forbidden word is the API's warning, and only that exact string. */
function expectNoForbiddenWords() {
  const text = (document.body.textContent ?? '').split(WARNING_VI).join('')
  for (const word of FORBIDDEN) expect(text).not.toMatch(word)
}

const fillPain = (sponsor = 'u-2') => {
  fireEvent.change(screen.getByLabelText('Điểm nghẽn'), { target: { value: 'Sai' } })
  fireEvent.change(screen.getByLabelText('Chỉ số đo'), { target: { value: 'Tỷ lệ' } })
  fireEvent.change(screen.getByLabelText('Đơn vị'), { target: { value: '%' } })
  fireEvent.change(screen.getByLabelText('Thời gian đo (ngày)'), { target: { value: '30' } })
  fireEvent.change(screen.getByLabelText('Nguồn số liệu'), { target: { value: 'Sổ' } })
  fireEvent.change(screen.getByLabelText('Điều kiện dừng'), { target: { value: 'Dừng' } })
  fireEvent.change(screen.getByLabelText('Người bảo trợ'), { target: { value: sponsor } })
}

describe('read view states', () => {
  test('loading, then an error with a retry that loads again', async () => {
    fetchJsonMock.mockReturnValueOnce(pendingForever())
    const first = render(<DxJourneyPanel canRecord={false} />)
    expect(screen.getByRole('status')).toHaveTextContent('Đang tải hành trình...')
    first.unmount()

    fetchJsonMock.mockRejectedValueOnce(new Error('x'))
    render(<DxJourneyPanel canRecord={false} />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Không tải được hành trình')
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    expect(await screen.findByText('Chưa có vòng nào.', { exact: false })).toBeInTheDocument()
  })

  test('empty state for a manager shows the four stages and the first action (the assessment)', async () => {
    render(<DxJourneyPanel canRecord />)
    expect(await screen.findByText(/Hành trình có bốn bước/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ghi bước tự đánh giá' })).toBeEnabled()
  })

  test('empty state for an officer has no form and no button', async () => {
    render(<DxJourneyPanel canRecord={false} />)
    await screen.findByText(/Hành trình có bốn bước/)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.getByText('Trưởng HTX ghi các bước của hành trình trên màn hình này.')).toBeInTheDocument()
  })

  test('the four stages are marked by text, the current one too', async () => {
    current = overview({ cycleNo: 1, stage: 'pain', records: [assessmentRecord(), painRecord()] })
    render(<DxJourneyPanel canRecord={false} />)
    const steps = await screen.findByRole('list', { name: 'Các bước hành trình' })
    expect(within(steps).getByText('Đánh giá').closest('li')).toHaveTextContent('Đã ghi')
    const currentStep = within(steps).getByText('Điểm nghẽn').closest('li')
    expect(currentStep).toHaveTextContent('Bước vừa ghi')
    expect(currentStep).toHaveAttribute('aria-current', 'step')
    expect(within(steps).getByText('Rà soát').closest('li')).toHaveTextContent('Chưa ghi')
  })

  test('a null owner name says it is no longer active; a missing owner says none', async () => {
    current = overview({
      cycleNo: 1, stage: 'pain',
      current: { owner: 'u-1', ownerName: null, backup: null, backupName: null, sponsor: 'u-2', sponsorName: 'Bình', goal: null, metric: null, nextAction: null },
      records: [painRecord({ baselineValue: 12, dataStatus: 'real' })],
    })
    render(<DxJourneyPanel canRecord={false} />)
    expect(await screen.findAllByText('Không còn hoạt động hoặc chưa tra được tên')).toHaveLength(1)
    expect(screen.getByText('Bình')).toBeInTheDocument()
    expect(screen.getAllByText('Chưa có').length).toBeGreaterThan(0)
  })

  test.each([
    ['ASSESSMENT_REQUIRED', 'Cần có bản tự đánh giá HPDI-Mini'],
    ['GOAL_NOT_ADOPTED', 'Chưa có kế hoạch mùa vụ'],
    ['NEXT_ACTION_NOT_DONE', 'Việc thắng nhanh chưa xong'],
    ['SOMETHING_NEW', 'Còn một điều kiện chưa đủ'],
  ])('blocker %s is a plain sentence', async (code, sentence) => {
    current = overview({ cycleNo: 1, stage: 'pain', blockers: [code], records: [painRecord()] })
    render(<DxJourneyPanel canRecord={false} />)
    expect(await screen.findByText(new RegExp(sentence))).toBeInTheDocument()
  })

  test('reviewDue shows a notice and the review form for a manager', async () => {
    current = overview({ cycleNo: 1, stage: 'quick_win', reviewDue: true, records: [assessmentRecord({ seq: 1 })] })
    render(<DxJourneyPanel canRecord />)
    expect(await screen.findByText('Việc thắng nhanh đã xong. Có thể ghi bước Rà soát.')).toBeInTheDocument()
    expect(screen.getByRole('form', { name: 'Rà soát việc thắng nhanh' })).toBeInTheDocument()
  })

  test('the gate is shown closed with each reason, the remedy and the P and D states, and no button', async () => {
    current = overview({ cycleNo: 1, stage: 'pain', records: [painRecord()] })
    render(<DxJourneyPanel canRecord={false} />)
    const gateSection = await screen.findByRole('region', { name: 'Cổng mở rộng' })
    expect(within(gateSection).getByText('Đang đóng: chưa mở rộng.')).toBeInTheDocument()
    for (const reason of ['Số đo ban đầu chưa phải số thật', 'Số đo sau khi làm chưa phải số thật', 'Bằng chứng về quy trình (P) chưa được xác minh', 'Bằng chứng về dữ liệu (D) chưa được xác minh']) {
      expect(within(gateSection).getByText(reason)).toBeInTheDocument()
    }
    expect(within(gateSection).getByText(/Hướng khắc phục: củng cố quy trình trước/)).toBeInTheDocument()
    expect(within(gateSection).getByText('Bằng chứng quy trình (P): Chưa có. Bằng chứng dữ liệu (D): Chưa có.')).toBeInTheDocument()
    expect(within(gateSection).queryByRole('button')).not.toBeInTheDocument()
  })

  test('earlier cycles stay collapsed behind a button and say when they are cut', async () => {
    current = overview({
      cycleNo: 2, stage: 'assessment', records: [assessmentRecord({ cycleNo: 2 })],
      earlier: { records: [painRecord({ cycleNo: 1, baselineValue: 7, dataStatus: 'real' })], more: true },
    })
    render(<DxJourneyPanel canRecord={false} />)
    const toggle = await screen.findByRole('button', { name: 'Xem các vòng trước (1 bước)' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Sai lệch phiếu cân')).not.toBeInTheDocument()
    fireEvent.click(toggle)
    expect(await screen.findByText('Sai lệch phiếu cân')).toBeInTheDocument()
    expect(screen.getByText('Vòng 1, Bước 2: Điểm nghẽn')).toBeInTheDocument()
    expect(screen.getByText('Chỉ hiện 1 bước gần nhất của các vòng trước.')).toBeInTheDocument()
  })

  test('each data status is worded; a null baseline reads as the status alone, never as 0', async () => {
    current = overview({
      cycleNo: 1, stage: 'pain',
      records: [assessmentRecord({ dataStatus: 'synthetic' }), painRecord({ dataStatus: 'insufficient_evidence', baselineValue: null })],
    })
    render(<DxJourneyPanel canRecord={false} />)
    expect(await screen.findByText('Dữ liệu mẫu')).toBeInTheDocument()
    expect(screen.getByText('Chỉ số: Tỷ lệ sai lệch. Số ban đầu: Chưa đủ dữ liệu')).toBeInTheDocument()
    expect(screen.queryByText(/Chưa đủ dữ liệu \(Chưa đủ/)).not.toBeInTheDocument()
    const text = document.body.textContent ?? ''
    expect(text).not.toMatch(/0 %/)
    expect(text).not.toMatch(/Số ban đầu: 0\b/)
  })

  test('a measured baseline reads with its unit and its status once; "Số thật" is the real wording', async () => {
    current = overview({
      cycleNo: 1, stage: 'pain',
      records: [painRecord({ baselineValue: 0, dataStatus: 'real', metricUnit: '%' })],
    })
    render(<DxJourneyPanel canRecord={false} />)
    expect(await screen.findByText('Chỉ số: Tỷ lệ sai lệch. Số ban đầu: 0 % (Số thật)')).toBeInTheDocument()
    expect(screen.getByText('Số thật', { selector: 'span' })).toBeInTheDocument()
  })

  test('the assessment record shows the fixed label and warning exactly as the API gives them', async () => {
    current = overview({ cycleNo: 1, stage: 'assessment', records: [assessmentRecord()] })
    render(<DxJourneyPanel canRecord={false} />)
    expect(await screen.findByText('Mức HPDI-Mini (tự đánh giá)')).toBeInTheDocument()
    expect(screen.getByText(WARNING_VI)).toBeInTheDocument()
  })
})

describe('forbidden words in every state', () => {
  const pain = (o: Record<string, unknown> = {}) => painRecord({ baselineValue: 3, dataStatus: 'real', ...o })

  test.each([
    ['manager, empty', () => overview(), true],
    ['manager, assessment with its warning', () => overview({ cycleNo: 1, stage: 'assessment', records: [assessmentRecord()] }), true],
    ['manager, pain with the metric and the goal', () => overview({
      cycleNo: 1, stage: 'pain', records: [assessmentRecord(), pain()],
      current: { owner: 'u-1', ownerName: 'An', backup: null, backupName: null, sponsor: 'u-2', sponsorName: 'Bình', goal: { key: 'harvest', labelVi: 'Thu hoạch đúng hạn' }, metric: { nameVi: 'Tỷ lệ', unit: '%', windowDays: 30, sourceVi: 'Sổ cân', baselineValue: 3, baselineStatus: 'real' }, nextAction: null },
    }), true],
    ['manager, review stage', () => overview({ cycleNo: 1, stage: 'review', records: [assessmentRecord(), reviewRecord({ afterValue: 5 })] }), true],
    ['manager, quick win with review due', () => overview({ cycleNo: 1, stage: 'quick_win', reviewDue: true, records: [assessmentRecord()] }), true],
    ['officer, with records and earlier cycles opened', () => overview({
      cycleNo: 2, stage: 'assessment', records: [assessmentRecord({ cycleNo: 2 })],
      earlier: { records: [pain({ cycleNo: 1 }), reviewRecord({ cycleNo: 1, afterValue: 5 })], more: true },
    }), false],
    ['accountant, closed gate with reasons', () => overview({ cycleNo: 1, stage: 'pain', records: [pain()] }), false],
    ['manager, quick win form shown', () => quickWinStage(), true],
    ['manager, quick win with no adopted plan', () => { choices = { ...CHOICES, goals: null }; return quickWinStage() }, true],
    ['manager, quick win with the partial task list', () => { choices = { ...CHOICES, tasksPartial: true }; return quickWinStage() }, true],
    ['manager, quick win with the choices read failed', () => { choicesFail = true; return quickWinStage() }, true],
  ])('%s has no forbidden word', async (_name, build, manager) => {
    current = build()
    const { unmount } = render(<DxJourneyPanel canRecord={manager} />)
    await screen.findByRole('region', { name: SECTION_NAME })
    const toggle = screen.queryByRole('button', { name: /Xem các vòng trước/ })
    if (toggle) fireEvent.click(toggle)
    expect(await screen.findByRole('region', { name: 'Cổng mở rộng' })).toBeInTheDocument()
    expectNoForbiddenWords()
    unmount()
  })

  test('the load-error state has no forbidden word', async () => {
    fetchJsonMock.mockRejectedValueOnce(new Error('x'))
    render(<DxJourneyPanel canRecord />)
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expectNoForbiddenWords()
  })

  test.each([
    ['ASSESSMENT_REQUIRED', 422],
    ['JOURNEY_CONFLICT', 409],
    ['JOURNEY_STAGE_NOT_ALLOWED', 422],
    ['MEASURE_INCONSISTENT', 422],
    ['VALIDATION_ERROR', 400],
    ['SOMETHING_ELSE', 500],
  ])('the refusal %s has no forbidden word', async (code, status) => {
    current = overview()
    render(<DxJourneyPanel canRecord />)
    fetchMock.mockResolvedValueOnce(respond(status, { error: { code, message: 'x' } }))
    fireEvent.click(await screen.findByRole('button', { name: 'Ghi bước tự đánh giá' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getAllByRole('alert').length).toBeGreaterThan(0))
    expectNoForbiddenWords()
  })

  test('the growth gate refusal has no forbidden word', async () => {
    current = overview({ cycleNo: 1, stage: 'quick_win', reviewDue: true, records: [assessmentRecord()] })
    render(<DxJourneyPanel canRecord />)
    const form = await screen.findByRole('form', { name: 'Rà soát việc thắng nhanh' })
    fireEvent.click(within(form).getByLabelText('Mở rộng (cần đủ bằng chứng)'))
    fireEvent.change(within(form).getByLabelText('Ghi chú quyết định'), { target: { value: 'Muốn mở rộng' } })
    fetchMock.mockResolvedValueOnce(respond(422, { error: { code: 'GROWTH_GATE_CLOSED', message: 'x', reasons: ['P_EVIDENCE_NOT_VERIFIED'], remedy: 'strengthen_process' } }))
    fireEvent.click(within(form).getByRole('button', { name: 'Ghi rà soát' }))
    await within(form).findByRole('alert')
    expectNoForbiddenWords()
  })
})

describe('recording by role', () => {
  test('an officer and an accountant see no form and never send a POST', async () => {
    current = overview({ cycleNo: 1, stage: 'pain', records: [painRecord()] })
    render(<DxJourneyPanel canRecord={false} />)
    await screen.findByText('Các bước của vòng 1', { exact: false })
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(screen.queryByRole('form')).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test('the assessment is a confirm step with no field, and posts only its stage', async () => {
    render(<DxJourneyPanel canRecord />)
    fetchMock.mockResolvedValueOnce(respond(201, { data: assessmentRecord() }))
    fireEvent.click(await screen.findByRole('button', { name: 'Ghi bước tự đánh giá' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/dx-journey/records')
    expect(JSON.parse(init.body)).toEqual({ stage: 'assessment' })
  })

  test('a blocked assessment has its confirm button disabled', async () => {
    current = overview({ blockers: ['ASSESSMENT_REQUIRED'] })
    render(<DxJourneyPanel canRecord />)
    expect(await screen.findByRole('button', { name: 'Ghi bước tự đánh giá' })).toBeDisabled()
    expect(screen.getByText(/Cần có bản tự đánh giá HPDI-Mini còn mới/)).toBeInTheDocument()
  })

  test('ASSESSMENT_REQUIRED from the server is a plain sentence and the form stays', async () => {
    render(<DxJourneyPanel canRecord />)
    fetchMock.mockResolvedValueOnce(respond(422, { error: { code: 'ASSESSMENT_REQUIRED', message: 'x' } }))
    fireEvent.click(await screen.findByRole('button', { name: 'Ghi bước tự đánh giá' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Cần làm bản tự đánh giá HPDI-Mini còn mới trước.')
    expect(screen.getByRole('button', { name: 'Ghi bước tự đánh giá' })).toBeEnabled()
  })

  test('the pain form is not sent while invalid, and the confirm button stays disabled', async () => {
    current = overview({ cycleNo: 1, stage: 'assessment', records: [assessmentRecord()] })
    render(<DxJourneyPanel canRecord />)
    const button = await screen.findByRole('button', { name: 'Ghi điểm nghẽn' })
    expect(button).toBeDisabled()
    fireEvent.submit(screen.getByRole('form', { name: 'Ghi điểm nghẽn' }))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test('the pain body matches the contract; a non-measured baseline is sent as null', async () => {
    current = overview({ cycleNo: 1, stage: 'assessment', records: [assessmentRecord()] })
    render(<DxJourneyPanel canRecord />)
    await screen.findByRole('button', { name: 'Ghi điểm nghẽn' })
    fireEvent.change(screen.getByLabelText('Điểm nghẽn'), { target: { value: '  Phiếu cân sai  ' } })
    fireEvent.change(screen.getByLabelText('Chỉ số đo'), { target: { value: 'Tỷ lệ sai lệch' } })
    fireEvent.change(screen.getByLabelText('Đơn vị'), { target: { value: '%' } })
    fireEvent.change(screen.getByLabelText('Thời gian đo (ngày)'), { target: { value: '30' } })
    fireEvent.change(screen.getByLabelText('Nguồn số liệu'), { target: { value: 'Sổ cân' } })
    fireEvent.change(screen.getByLabelText('Điều kiện dừng'), { target: { value: 'Dừng nếu vẫn sai' } })
    fireEvent.change(screen.getByLabelText('Người bảo trợ'), { target: { value: 'u-2' } })
    expect(screen.getByLabelText(/Giá trị ban đầu/)).toBeDisabled()
    fetchMock.mockResolvedValueOnce(respond(201, { data: painRecord() }))
    fireEvent.click(screen.getByRole('button', { name: 'Ghi điểm nghẽn' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      stage: 'pain', painVi: 'Phiếu cân sai', metricNameVi: 'Tỷ lệ sai lệch', metricUnit: '%', metricWindowDays: 30, metricSourceVi: 'Sổ cân',
      baselineValue: null, dataStatus: 'insufficient_evidence', stopCriteriaVi: 'Dừng nếu vẫn sai', sponsorUserId: 'u-2',
    })
  })

  test('a measured baseline is sent as a number', async () => {
    current = overview({ cycleNo: 1, stage: 'assessment', records: [assessmentRecord()] })
    render(<DxJourneyPanel canRecord />)
    await screen.findByRole('button', { name: 'Ghi điểm nghẽn' })
    fillPain()
    fireEvent.change(screen.getByLabelText('Loại số liệu'), { target: { value: 'real' } })
    fireEvent.change(screen.getByLabelText(/Giá trị ban đầu/), { target: { value: '12.5' } })
    fetchMock.mockResolvedValueOnce(respond(201, { data: painRecord() }))
    fireEvent.click(screen.getByRole('button', { name: 'Ghi điểm nghẽn' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ dataStatus: 'real', baselineValue: 12.5 })
  })

  test('a 201 reads the journey again and returns the focus to the section heading', async () => {
    current = overview({ cycleNo: 1, stage: 'assessment', records: [assessmentRecord()] })
    render(<DxJourneyPanel canRecord />)
    await screen.findByRole('button', { name: 'Ghi điểm nghẽn' })
    fillPain()
    current = overview({ cycleNo: 1, stage: 'pain', records: [assessmentRecord(), painRecord()] })
    fetchMock.mockResolvedValueOnce(respond(201, { data: painRecord() }))
    const before = fetchJsonMock.mock.calls.filter(([url]) => url === '/api/dx-journey').length
    fireEvent.click(screen.getByRole('button', { name: 'Ghi điểm nghẽn' }))
    await waitFor(() => expect(fetchJsonMock.mock.calls.filter(([url]) => url === '/api/dx-journey').length).toBeGreaterThan(before))
    await waitFor(() => expect(screen.getByRole('heading', { name: SECTION_NAME })).toHaveFocus())
    expect(await screen.findByRole('form', { name: 'Ghi việc thắng nhanh' })).toBeInTheDocument()
  })

  test('JOURNEY_STAGE_NOT_ALLOWED is a plain sentence and the journey is read again', async () => {
    current = overview({ cycleNo: 1, stage: 'assessment', records: [assessmentRecord()] })
    render(<DxJourneyPanel canRecord />)
    await screen.findByRole('button', { name: 'Ghi điểm nghẽn' })
    fillPain()
    fetchMock.mockResolvedValueOnce(respond(422, { error: { code: 'JOURNEY_STAGE_NOT_ALLOWED', message: 'x' } }))
    const before = fetchJsonMock.mock.calls.filter(([url]) => url === '/api/dx-journey').length
    fireEvent.click(screen.getByRole('button', { name: 'Ghi điểm nghẽn' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Bước này chưa đến lúc')
    await waitFor(() => expect(fetchJsonMock.mock.calls.filter(([url]) => url === '/api/dx-journey').length).toBeGreaterThan(before))
  })

  test('SPONSOR_NOT_ELIGIBLE keeps the typed values in the form', async () => {
    current = overview({ cycleNo: 1, stage: 'assessment', records: [assessmentRecord()] })
    render(<DxJourneyPanel canRecord />)
    await screen.findByRole('button', { name: 'Ghi điểm nghẽn' })
    fillPain()
    fetchMock.mockResolvedValueOnce(respond(422, { error: { code: 'SPONSOR_NOT_ELIGIBLE', message: 'x' } }))
    fireEvent.click(screen.getByRole('button', { name: 'Ghi điểm nghẽn' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Người bảo trợ phải là trưởng HTX')
    expect(screen.getByLabelText('Điểm nghẽn')).toHaveValue('Sai')
  })

  test('a review refused by the growth gate shows the reasons and the remedy inside the form', async () => {
    current = overview({ cycleNo: 1, stage: 'quick_win', reviewDue: true, records: [assessmentRecord()] })
    render(<DxJourneyPanel canRecord />)
    const form = await screen.findByRole('form', { name: 'Rà soát việc thắng nhanh' })
    fireEvent.click(within(form).getByLabelText('Mở rộng (cần đủ bằng chứng)'))
    fireEvent.change(within(form).getByLabelText('Ghi chú quyết định'), { target: { value: 'Muốn mở rộng' } })
    fetchMock.mockResolvedValueOnce(respond(422, {
      error: { code: 'GROWTH_GATE_CLOSED', message: 'x', reasons: ['P_EVIDENCE_NOT_VERIFIED', 'D_EVIDENCE_NOT_VERIFIED'], remedy: 'strengthen_process' },
    }))
    fireEvent.click(within(form).getByRole('button', { name: 'Ghi rà soát' }))
    const alert = await within(form).findByRole('alert')
    expect(alert).toHaveTextContent('Chưa mở rộng được: cổng tăng trưởng đang đóng.')
    expect(alert).toHaveTextContent('Bằng chứng về quy trình (P) chưa được xác minh')
    expect(alert).toHaveTextContent('Bằng chứng về dữ liệu (D) chưa được xác minh')
    expect(alert).toHaveTextContent('củng cố quy trình trước')
    expect(within(form).getByLabelText('Ghi chú quyết định')).toHaveValue('Muốn mở rộng')
  })

  test('the review body matches the contract', async () => {
    current = overview({ cycleNo: 1, stage: 'quick_win', reviewDue: true, records: [assessmentRecord()] })
    render(<DxJourneyPanel canRecord />)
    const form = await screen.findByRole('form', { name: 'Rà soát việc thắng nhanh' })
    fireEvent.click(within(form).getByLabelText('Giữ lại và đo tiếp'))
    fireEvent.change(within(form).getByLabelText('Ghi chú quyết định'), { target: { value: ' Đo thêm ' } })
    fetchMock.mockResolvedValueOnce(respond(201, { data: reviewRecord() }))
    fireEvent.click(within(form).getByRole('button', { name: 'Ghi rà soát' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      stage: 'review', afterValue: null, dataStatus: 'insufficient_evidence', decision: 'hold', decisionNoteVi: 'Đo thêm',
    })
  })

  test('the correction A: a review with no after value reads as no data, never as 0', async () => {
    current = overview({ cycleNo: 1, stage: 'review', records: [assessmentRecord(), reviewRecord({ afterValue: null })] })
    render(<DxJourneyPanel canRecord={false} />)
    expect(await screen.findByText('Giá trị sau khi làm: Chưa đủ dữ liệu')).toBeInTheDocument()
    expect(document.body.textContent ?? '').not.toMatch(/Giá trị sau khi làm: 0/)
  })
})

describe('refusals that move the journey on', () => {
  test('a 409 conflict is shown even when the re-read shows another stage and the form unmounts', async () => {
    current = overview()
    render(<DxJourneyPanel canRecord />)
    fetchMock.mockImplementationOnce(async () => {
      current = overview({ cycleNo: 1, stage: 'assessment', records: [assessmentRecord()] })
      return respond(409, { error: { code: 'JOURNEY_CONFLICT', message: 'x' } })
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Ghi bước tự đánh giá' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Có người vừa ghi cùng lúc')
    expect(await screen.findByRole('button', { name: 'Ghi điểm nghẽn' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ghi bước tự đánh giá' })).not.toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Có người vừa ghi cùng lúc')
  })

  test('a 422 stage refusal is shown when the re-read moves the journey on', async () => {
    current = overview()
    render(<DxJourneyPanel canRecord />)
    fetchMock.mockImplementationOnce(async () => {
      current = overview({ cycleNo: 1, stage: 'pain', records: [assessmentRecord()] })
      return respond(422, { error: { code: 'JOURNEY_STAGE_NOT_ALLOWED', message: 'x' } })
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Ghi bước tự đánh giá' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Bước này chưa đến lúc')
  })
})

describe('form refusals and double submit', () => {
  test('MEASURE_INCONSISTENT and VALIDATION_ERROR are plain sentences and the values stay', async () => {
    current = overview({ cycleNo: 1, stage: 'assessment', records: [assessmentRecord()] })
    render(<DxJourneyPanel canRecord />)
    await screen.findByRole('button', { name: 'Ghi điểm nghẽn' })
    fillPain()
    fetchMock.mockResolvedValueOnce(respond(422, { error: { code: 'MEASURE_INCONSISTENT', message: 'x' } }))
    fireEvent.click(screen.getByRole('button', { name: 'Ghi điểm nghẽn' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Số liệu chưa khớp')
    fetchMock.mockResolvedValueOnce(respond(400, { error: { code: 'VALIDATION_ERROR', message: 'Validation Error' } }))
    fireEvent.click(screen.getByRole('button', { name: 'Ghi điểm nghẽn' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Thông tin chưa đúng quy định'))
    expect(screen.getByLabelText('Điểm nghẽn')).toHaveValue('Sai')
  })

  test('two fast submits of the assessment send one request', async () => {
    current = overview()
    render(<DxJourneyPanel canRecord />)
    const button = await screen.findByRole('button', { name: 'Ghi bước tự đánh giá' })
    let finish: (v: unknown) => void = () => undefined
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
    fireEvent.click(button)
    fireEvent.click(button)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    finish(respond(201, { data: assessmentRecord() }))
  })

  test('two fast submits of the pain form send one request', async () => {
    current = overview({ cycleNo: 1, stage: 'assessment', records: [assessmentRecord()] })
    render(<DxJourneyPanel canRecord />)
    const button = await screen.findByRole('button', { name: 'Ghi điểm nghẽn' })
    fillPain()
    let finish: (v: unknown) => void = () => undefined
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
    fireEvent.click(button)
    fireEvent.click(button)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    finish(respond(201, { data: painRecord() }))
  })

  test('two fast submits of the review form send one request', async () => {
    current = overview({ cycleNo: 1, stage: 'quick_win', reviewDue: true, records: [assessmentRecord()] })
    render(<DxJourneyPanel canRecord />)
    const form = await screen.findByRole('form', { name: 'Rà soát việc thắng nhanh' })
    fireEvent.click(within(form).getByLabelText('Dừng'))
    fireEvent.change(within(form).getByLabelText('Ghi chú quyết định'), { target: { value: 'Dừng lại' } })
    const button = within(form).getByRole('button', { name: 'Ghi rà soát' })
    let finish: (v: unknown) => void = () => undefined
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
    fireEvent.click(button)
    fireEvent.click(button)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    finish(respond(201, { data: reviewRecord({ decision: 'stop' }) }))
  })
})

describe('copy and accessibility', () => {
  test('the section is named by its heading, and the earlier toggle names its region only while open', async () => {
    current = overview({ cycleNo: 2, stage: 'assessment', records: [assessmentRecord({ cycleNo: 2 })], earlier: { records: [painRecord({ cycleNo: 1 })], more: false } })
    render(<DxJourneyPanel canRecord={false} />)
    expect(await screen.findByRole('region', { name: SECTION_NAME })).toBeInTheDocument()
    const toggle = screen.getByRole('button', { name: 'Xem các vòng trước (1 bước)' })
    expect(toggle).not.toHaveAttribute('aria-controls')
    fireEvent.click(toggle)
    expect(screen.getByRole('button', { name: 'Ẩn các vòng trước' })).toHaveAttribute('aria-controls', 'dx-journey-earlier')
  })

  test('an unknown gate reason and an unknown remedy get one plain sentence each', async () => {
    current = overview({ cycleNo: 1, stage: 'pain', records: [painRecord()], gate: gate({ reasons: ['SOMETHING_NEW'], remedy: 'something_new' as never }) })
    render(<DxJourneyPanel canRecord={false} />)
    const gateSection = await screen.findByRole('region', { name: 'Cổng mở rộng' })
    expect(within(gateSection).getByText('Lý do khác, chưa có mô tả.')).toBeInTheDocument()
    expect(within(gateSection).getByText('Hướng khắc phục: chưa có mô tả. Hãy báo người quản trị hệ thống.')).toBeInTheDocument()
    expect(within(gateSection).queryByText('SOMETHING_NEW')).not.toBeInTheDocument()
  })

  test('a review value in an earlier cycle takes the unit of that cycle pain record, or says the unit is unknown', async () => {
    current = overview({
      cycleNo: 3, stage: 'assessment', records: [assessmentRecord({ cycleNo: 3 })],
      earlier: { records: [painRecord({ cycleNo: 2, metricUnit: 'kg' }), reviewRecord({ cycleNo: 2, seq: 4, afterValue: 5 }), reviewRecord({ id: 'r-r9', cycleNo: 1, seq: 4, afterValue: 6 })], more: false },
    })
    render(<DxJourneyPanel canRecord={false} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Xem các vòng trước (3 bước)' }))
    expect(await screen.findByText('Giá trị sau khi làm: 5 kg')).toBeInTheDocument()
    expect(screen.getByText('Giá trị sau khi làm: 6 (chưa rõ đơn vị)')).toBeInTheDocument()
  })

  test('a 201 returns the focus to the section heading', async () => {
    current = overview()
    render(<DxJourneyPanel canRecord />)
    fetchMock.mockResolvedValueOnce(respond(201, { data: assessmentRecord() }))
    current = overview({ cycleNo: 1, stage: 'assessment', records: [assessmentRecord()] })
    fireEvent.click(await screen.findByRole('button', { name: 'Ghi bước tự đánh giá' }))
    await waitFor(() => expect(screen.getByRole('heading', { name: SECTION_NAME })).toHaveFocus())
  })
})

const quickWinStage = () => overview({ cycleNo: 1, stage: 'pain', records: [assessmentRecord(), painRecord()] })
const choicesCalls = () => fetchJsonMock.mock.calls.filter(([url]) => url === '/api/dx-journey/choices').length
const quickWinForm = () => screen.findByRole('form', { name: 'Ghi việc thắng nhanh' })
const submitButton = () => screen.getByRole('button', { name: 'Ghi việc thắng nhanh' })
const pickQuickWin = (owner = 'u-2', goal = 'harvest', task = 't-1') => {
  fireEvent.change(screen.getByLabelText('Người phụ trách'), { target: { value: owner } })
  fireEvent.change(screen.getByLabelText('Mục tiêu'), { target: { value: goal } })
  fireEvent.change(screen.getByLabelText('Việc tiếp theo'), { target: { value: task } })
}

describe('the quick win form', () => {
  test('the write sends the owner, backupUserId null for "Không có", the goal and the task', async () => {
    current = quickWinStage()
    render(<DxJourneyPanel canRecord />)
    await quickWinForm()
    pickQuickWin('u-2', 'harvest', 't-1')
    fetchMock.mockResolvedValueOnce(respond(201, { data: {} }))
    fireEvent.click(submitButton())
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(fetchMock.mock.calls[0][0]).toBe('/api/dx-journey/records')
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ stage: 'quick_win', ownerUserId: 'u-2', backupUserId: null, goalKey: 'harvest', nextActionTaskId: 't-1' })
  })

  test('a chosen backup is sent as its id', async () => {
    current = quickWinStage()
    render(<DxJourneyPanel canRecord />)
    await quickWinForm()
    pickQuickWin('u-2', 'harvest', 't-1')
    fireEvent.change(screen.getByLabelText('Người dự phòng'), { target: { value: 'u-1' } })
    fetchMock.mockResolvedValueOnce(respond(201, { data: {} }))
    fireEvent.click(submitButton())
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ backupUserId: 'u-1' })
  })

  test('the backup list never offers the owner, and choosing the owner as backup clears the backup', async () => {
    current = quickWinStage()
    render(<DxJourneyPanel canRecord />)
    await quickWinForm()
    fireEvent.change(screen.getByLabelText('Người dự phòng'), { target: { value: 'u-1' } })
    fireEvent.change(screen.getByLabelText('Người phụ trách'), { target: { value: 'u-1' } })
    expect(screen.getByLabelText('Người dự phòng')).toHaveValue('none')
    fireEvent.change(screen.getByLabelText('Người phụ trách'), { target: { value: 'u-2' } })
    const backups = within(screen.getByLabelText('Người dự phòng'))
    expect(backups.queryByRole('option', { name: 'Bình (Cán bộ)' })).not.toBeInTheDocument()
    expect(backups.getByRole('option', { name: 'An (Trưởng HTX)' })).toBeInTheDocument()
  })

  test('the owner who was chosen as backup is never sent as the backup', async () => {
    current = quickWinStage()
    render(<DxJourneyPanel canRecord />)
    await quickWinForm()
    fireEvent.change(screen.getByLabelText('Người dự phòng'), { target: { value: 'u-1' } })
    pickQuickWin('u-1', 'harvest', 't-1')
    fetchMock.mockResolvedValueOnce(respond(201, { data: {} }))
    fireEvent.click(submitButton())
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ ownerUserId: 'u-1', backupUserId: null })
  })

  test('the task list holds only the tasks of the chosen goal, and changing the goal clears the task', async () => {
    current = quickWinStage()
    render(<DxJourneyPanel canRecord />)
    await quickWinForm()
    fireEvent.change(screen.getByLabelText('Người phụ trách'), { target: { value: 'u-2' } })
    fireEvent.change(screen.getByLabelText('Mục tiêu'), { target: { value: 'harvest' } })
    const tasks = within(screen.getByLabelText('Việc tiếp theo'))
    expect(tasks.getByRole('option', { name: /Sửa cân/ })).toBeInTheDocument()
    expect(tasks.queryByRole('option', { name: /Kiểm nhiệt/ })).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Việc tiếp theo'), { target: { value: 't-1' } })
    expect(submitButton()).toBeEnabled()
    fireEvent.change(screen.getByLabelText('Mục tiêu'), { target: { value: 'dry' } })
    expect(submitButton()).toBeDisabled()
    // Going back to the first goal does not bring its old task back: the task was cleared on the change.
    fireEvent.change(screen.getByLabelText('Mục tiêu'), { target: { value: 'harvest' } })
    expect(submitButton()).toBeDisabled()
  })

  test('the submit button stays disabled until owner, goal and task are all chosen', async () => {
    current = quickWinStage()
    render(<DxJourneyPanel canRecord />)
    await quickWinForm()
    expect(submitButton()).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Người phụ trách'), { target: { value: 'u-2' } })
    fireEvent.change(screen.getByLabelText('Mục tiêu'), { target: { value: 'harvest' } })
    expect(submitButton()).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Việc tiếp theo'), { target: { value: 't-1' } })
    expect(submitButton()).toBeEnabled()
  })

  test('a person without a name reads as "Chưa tra được tên" with the role', async () => {
    choices = { ...CHOICES, people: [...CHOICES.people, { userId: 'u-4', name: null, role: 'officer' }] }
    current = quickWinStage()
    render(<DxJourneyPanel canRecord />)
    await quickWinForm()
    expect(within(screen.getByLabelText('Người phụ trách')).getByRole('option', { name: 'Chưa tra được tên (Cán bộ)' })).toBeInTheDocument()
  })

  test('no adopted plan: a plain line and no form', async () => {
    choices = { ...CHOICES, goals: null, tasks: [] }
    current = quickWinStage()
    render(<DxJourneyPanel canRecord />)
    expect(await screen.findByText('Chưa có kế hoạch mùa vụ được thông qua cho mùa này, nên chưa chọn được mục tiêu.')).toBeInTheDocument()
    expect(screen.queryByRole('form', { name: 'Ghi việc thắng nhanh' })).not.toBeInTheDocument()
  })

  test('a goal with no open task says so and links to the tasks screen', async () => {
    current = quickWinStage()
    render(<DxJourneyPanel canRecord />)
    await quickWinForm()
    fireEvent.change(screen.getByLabelText('Mục tiêu'), { target: { value: 'store' } })
    expect(screen.getByText(/Chưa có việc đang mở gắn với mục tiêu này/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Mở màn hình Việc' })).toHaveAttribute('href', '/manager/tasks')
    expect(screen.queryByLabelText('Việc tiếp theo')).not.toBeInTheDocument()
  })

  test('a partial task list says only the first 200 are shown', async () => {
    choices = { ...CHOICES, tasksPartial: true }
    current = quickWinStage()
    render(<DxJourneyPanel canRecord />)
    expect(await screen.findByText('Chỉ có 200 việc đầu tiên được hiện ở đây.')).toBeInTheDocument()
  })

  test('a failed choices read shows an alert, and Thử lại reads them again', async () => {
    choicesFail = true
    current = quickWinStage()
    render(<DxJourneyPanel canRecord />)
    expect(await screen.findByRole('alert')).toHaveTextContent(CHOICES_FAILED)
    choicesFail = false
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    expect(await quickWinForm()).toBeInTheDocument()
  })

  test('the choices are read once on load, and again after a written record and after a refused quick win', async () => {
    current = quickWinStage()
    render(<DxJourneyPanel canRecord />)
    await quickWinForm()
    expect(choicesCalls()).toBe(1)
    pickQuickWin()
    fetchMock.mockResolvedValueOnce(respond(422, { error: { code: 'GOAL_NOT_ADOPTED', message: 'x' } }))
    fireEvent.click(submitButton())
    await waitFor(() => expect(choicesCalls()).toBe(2))
    fetchMock.mockResolvedValueOnce(respond(201, { data: {} }))
    fireEvent.click(submitButton())
    await waitFor(() => expect(choicesCalls()).toBe(3))
  })

  test('an officer and an accountant never read the choices', async () => {
    current = quickWinStage()
    render(<DxJourneyPanel canRecord={false} />)
    expect(await screen.findByText('Trưởng HTX ghi các bước của hành trình trên màn hình này.')).toBeInTheDocument()
    expect(choicesCalls()).toBe(0)
  })

  test('the sponsor list offers every person of the choices, accountants too', async () => {
    current = overview({ cycleNo: 1, stage: 'assessment', records: [assessmentRecord()] })
    render(<DxJourneyPanel canRecord />)
    const sponsor = await screen.findByLabelText('Người bảo trợ')
    expect(within(sponsor).getByRole('option', { name: 'Hương (Kế toán)' })).toBeInTheDocument()
  })

  test.each([
    ['OWNER_NOT_ELIGIBLE', 'Người phụ trách phải là trưởng HTX'],
    ['BACKUP_NOT_ELIGIBLE', 'Người dự phòng phải là trưởng HTX'],
    ['BACKUP_IS_OWNER', 'Người dự phòng phải khác người phụ trách'],
    ['GOAL_NOT_ADOPTED', 'Mục tiêu này không còn trong kế hoạch đã thông qua'],
    ['NEXT_ACTION_INVALID', 'Việc này đã xong hoặc không còn gắn với mục tiêu đã chọn'],
  ])('the refusal %s is a plain sentence and the form keeps the choices', async (code, sentence) => {
    current = quickWinStage()
    render(<DxJourneyPanel canRecord />)
    await quickWinForm()
    pickQuickWin('u-2', 'harvest', 't-1')
    fetchMock.mockResolvedValueOnce(respond(422, { error: { code, message: 'x' } }))
    fireEvent.click(submitButton())
    expect(await screen.findByRole('alert')).toHaveTextContent(sentence)
    expect(screen.getByLabelText('Người phụ trách')).toHaveValue('u-2')
    expect(screen.getByLabelText('Việc tiếp theo')).toHaveValue('t-1')
  })

  test('two fast submits of the quick win send one request', async () => {
    current = quickWinStage()
    render(<DxJourneyPanel canRecord />)
    const form = await quickWinForm()
    pickQuickWin()
    let finish: (v: unknown) => void = () => undefined
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
    fireEvent.submit(form)
    fireEvent.submit(form)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    finish(respond(201, { data: {} }))
  })
})

describe('the correction B: a refusal that moves the journey stays on screen when the journey cannot be read again', () => {
  test.each([
    ['JOURNEY_STAGE_NOT_ALLOWED', 'Bước này chưa đến lúc'],
    ['JOURNEY_CONFLICT', 'Có người vừa ghi cùng lúc'],
  ])('%s shows its sentence with the load error and a retry', async (code, sentence) => {
    current = overview({ cycleNo: 1, stage: 'assessment', records: [assessmentRecord()] })
    render(<DxJourneyPanel canRecord />)
    await screen.findByRole('button', { name: 'Ghi điểm nghẽn' })
    fillPain()
    fetchMock.mockImplementationOnce(async () => {
      journeyFail = true
      return respond(422, { error: { code, message: 'x' } })
    })
    fireEvent.click(screen.getByRole('button', { name: 'Ghi điểm nghẽn' }))
    expect(await screen.findByText(LOAD_FAILED)).toBeInTheDocument()
    expect(screen.getAllByRole('alert').some((el) => (el.textContent ?? '').includes(sentence))).toBe(true)
    journeyFail = false
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    expect(await screen.findByRole('region', { name: SECTION_NAME })).toBeInTheDocument()
  })
})

describe('a choice the current choices no longer offer is not sent', () => {
  const refuseWith = (code: string, change: () => void) => {
    fetchMock.mockImplementationOnce(async () => {
      change()
      return respond(422, { error: { code, message: 'x' } })
    })
  }

  test('an owner who is no longer offered: the button is disabled and nothing more is sent', async () => {
    current = quickWinStage()
    render(<DxJourneyPanel canRecord />)
    const form = await quickWinForm()
    pickQuickWin('u-2', 'harvest', 't-1')
    refuseWith('OWNER_NOT_ELIGIBLE', () => { choices = { ...CHOICES, people: CHOICES.people.filter((p) => p.userId !== 'u-2') } })
    fireEvent.click(submitButton())
    expect(await screen.findByRole('alert')).toHaveTextContent('Người phụ trách phải là trưởng HTX')
    await waitFor(() => expect(choicesCalls()).toBe(2))
    expect(submitButton()).toBeDisabled()
    fireEvent.submit(form)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  test('a task that is no longer offered: the button is disabled', async () => {
    current = quickWinStage()
    render(<DxJourneyPanel canRecord />)
    await quickWinForm()
    pickQuickWin('u-2', 'harvest', 't-1')
    refuseWith('NEXT_ACTION_INVALID', () => { choices = { ...CHOICES, tasks: CHOICES.tasks.filter((t) => t.id !== 't-1') } })
    fireEvent.click(submitButton())
    expect(await screen.findByRole('alert')).toHaveTextContent('Việc này đã xong')
    await waitFor(() => expect(choicesCalls()).toBe(2))
    expect(submitButton()).toBeDisabled()
  })

  test('a backup who is no longer offered is sent as null', async () => {
    current = quickWinStage()
    render(<DxJourneyPanel canRecord />)
    await quickWinForm()
    pickQuickWin('u-2', 'harvest', 't-1')
    fireEvent.change(screen.getByLabelText('Người dự phòng'), { target: { value: 'u-1' } })
    refuseWith('BACKUP_NOT_ELIGIBLE', () => { choices = { ...CHOICES, people: CHOICES.people.filter((p) => p.userId !== 'u-1') } })
    fireEvent.click(submitButton())
    expect(await screen.findByRole('alert')).toHaveTextContent('Người dự phòng phải là trưởng HTX')
    await waitFor(() => expect(choicesCalls()).toBe(2))
    fetchMock.mockResolvedValueOnce(respond(201, { data: {} }))
    fireEvent.click(submitButton())
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ stage: 'quick_win', ownerUserId: 'u-2', backupUserId: null, goalKey: 'harvest', nextActionTaskId: 't-1' })
  })

  test('a goal that is no longer adopted: the button is disabled', async () => {
    current = quickWinStage()
    render(<DxJourneyPanel canRecord />)
    await quickWinForm()
    pickQuickWin('u-2', 'harvest', 't-1')
    refuseWith('GOAL_NOT_ADOPTED', () => { choices = { ...CHOICES, goals: (CHOICES.goals ?? []).filter((g) => g.key !== 'harvest') } })
    fireEvent.click(submitButton())
    expect(await screen.findByRole('alert')).toHaveTextContent('Mục tiêu này không còn')
    await waitFor(() => expect(choicesCalls()).toBe(2))
    expect(submitButton()).toBeDisabled()
  })
})

describe('the quick-win states: forbidden words, a failed re-read, and a late older answer', () => {
  test.each(['OWNER_NOT_ELIGIBLE', 'BACKUP_NOT_ELIGIBLE', 'BACKUP_IS_OWNER', 'GOAL_NOT_ADOPTED', 'NEXT_ACTION_INVALID'])('the refusal %s has no forbidden word', async (code) => {
    current = quickWinStage()
    render(<DxJourneyPanel canRecord />)
    await quickWinForm()
    pickQuickWin()
    fetchMock.mockResolvedValueOnce(respond(422, { error: { code, message: 'x' } }))
    fireEvent.click(submitButton())
    await screen.findByRole('alert')
    await waitFor(() => expect(choicesCalls()).toBe(2))
    expectNoForbiddenWords()
  })

  test('a goal without an open task has no forbidden word', async () => {
    current = quickWinStage()
    render(<DxJourneyPanel canRecord />)
    await quickWinForm()
    fireEvent.change(screen.getByLabelText('Mục tiêu'), { target: { value: 'store' } })
    expect(screen.getByText(/Chưa có việc đang mở/)).toBeInTheDocument()
    expectNoForbiddenWords()
  })

  test('a failed re-read after a refused quick win hides the form and shows the retry', async () => {
    current = quickWinStage()
    render(<DxJourneyPanel canRecord />)
    await quickWinForm()
    pickQuickWin()
    fetchMock.mockImplementationOnce(async () => {
      choicesFail = true
      return respond(422, { error: { code: 'GOAL_NOT_ADOPTED', message: 'x' } })
    })
    fireEvent.click(submitButton())
    expect(await screen.findByText(CHOICES_FAILED)).toBeInTheDocument()
    expect(screen.queryByRole('form', { name: 'Ghi việc thắng nhanh' })).not.toBeInTheDocument()
    choicesFail = false
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    expect(await quickWinForm()).toBeInTheDocument()
  })

  test('a failed re-read after a written assessment hides the pain form', async () => {
    current = overview({ cycleNo: 1, stage: 'assessment', records: [assessmentRecord()] })
    render(<DxJourneyPanel canRecord />)
    await screen.findByRole('button', { name: 'Ghi điểm nghẽn' })
    fillPain()
    fetchMock.mockImplementationOnce(async () => {
      choicesFail = true
      return respond(201, { data: painRecord() })
    })
    fireEvent.click(screen.getByRole('button', { name: 'Ghi điểm nghẽn' }))
    expect(await screen.findByText(CHOICES_FAILED)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ghi điểm nghẽn' })).not.toBeInTheDocument()
  })

  test('an older choices answer that arrives after a newer one is dropped', async () => {
    // Two overlapping reads: a double click on Thử lại while the first retry is still pending.
    choicesFail = true
    current = quickWinStage()
    render(<DxJourneyPanel canRecord />)
    await screen.findByText(CHOICES_FAILED)
    choicesFail = false
    let late: (v: unknown) => void = () => undefined
    fetchJsonMock.mockImplementationOnce(() => new Promise((resolve) => (late = resolve)))
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    expect(await quickWinForm()).toBeInTheDocument()
    await act(async () => late({ data: { ...CHOICES, tasksPartial: true } }))
    expect(screen.queryByText('Chỉ có 200 việc đầu tiên được hiện ở đây.')).not.toBeInTheDocument()
  })

  test('a manager load never asks for the assignees list', async () => {
    current = quickWinStage()
    render(<DxJourneyPanel canRecord />)
    await quickWinForm()
    const urls = [...fetchJsonMock.mock.calls.map(([url]) => url), ...fetchMock.mock.calls.map(([url]) => url)]
    expect(urls).toContain('/api/dx-journey/choices')
    expect(urls).not.toContain('/api/staff-tasks/assignees')
  })
})

describe('no request to the assignees list', () => {
  test('the feature source never asks for the assignees list', () => {
    const dir = path.join(__dirname, '../../../components/features/dx-journey')
    for (const file of fs.readdirSync(dir)) {
      expect(fs.readFileSync(path.join(dir, file), 'utf8')).not.toContain('/api/staff-tasks/assignees')
    }
  })
})
