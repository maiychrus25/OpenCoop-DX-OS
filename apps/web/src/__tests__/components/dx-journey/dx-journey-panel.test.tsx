// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import type { JourneyOverview, JourneyRecordView } from '@/application/dx-journey/DxJourneyService'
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

const ASSIGNEES = { assignees: [{ ref: 'user:u-2', name: 'Bình', role: 'officer' }, { ref: 'user:u-1', name: 'An', role: 'manager' }] }

let current: JourneyOverview
const respond = (status: number, body: unknown = {}) => ({ ok: status < 400, status, json: async () => body })

beforeEach(() => {
  jest.clearAllMocks()
  current = overview()
  fetchJsonMock.mockImplementation(async (url: string) => (url === '/api/dx-journey' ? { data: current } : ASSIGNEES))
})

const pendingForever = () => new Promise<never>(() => undefined)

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
    const current_ = within(steps).getByText('Điểm nghẽn').closest('li')
    expect(current_).toHaveTextContent('Bước vừa ghi')
    expect(current_).toHaveAttribute('aria-current', 'step')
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

  test('each data status is worded, and a null baseline is never shown as 0', async () => {
    current = overview({
      cycleNo: 1, stage: 'pain',
      records: [
        assessmentRecord({ dataStatus: 'synthetic' }),
        painRecord({ dataStatus: 'insufficient_evidence', baselineValue: null }),
      ],
    })
    render(<DxJourneyPanel canRecord={false} />)
    expect(await screen.findByText('Dữ liệu mẫu')).toBeInTheDocument()
    expect(screen.getAllByText('Chưa đủ dữ liệu').length).toBeGreaterThan(0)
    expect(screen.queryByText(/^0 %/)).not.toBeInTheDocument()
    expect(screen.queryByText(/^0$/)).not.toBeInTheDocument()
  })

  test('the assessment record shows the fixed label and warning, and the forbidden words never appear', async () => {
    const states: JourneyOverview[] = [
      overview(),
      overview({ cycleNo: 1, stage: 'assessment', records: [assessmentRecord()], blockers: ['ASSESSMENT_REQUIRED'] }),
      overview({ cycleNo: 1, stage: 'pain', records: [assessmentRecord(), painRecord({ baselineValue: 3, dataStatus: 'real' })], current: { owner: 'u-1', ownerName: 'An', backup: null, backupName: null, sponsor: 'u-2', sponsorName: 'Bình', goal: { key: 'harvest', labelVi: 'Thu hoạch đúng hạn' }, metric: { nameVi: 'Tỷ lệ', unit: '%', windowDays: 30, sourceVi: 'Sổ cân', baselineValue: 3, baselineStatus: 'real' }, nextAction: null } }),
      overview({ cycleNo: 1, stage: 'review', records: [assessmentRecord(), reviewRecord()] }),
      overview({ cycleNo: 1, stage: 'quick_win', reviewDue: true, records: [assessmentRecord()], earlier: { records: [assessmentRecord({ cycleNo: 0 })], more: false } }),
    ]
    for (const state of states) {
      current = state
      const { unmount } = render(<DxJourneyPanel canRecord />)
      await screen.findByRole('heading', { name: 'Hành trình chuyển đổi số' })
      await waitFor(() => expect(screen.queryByText('Đang tải hành trình...')).not.toBeInTheDocument())
      const text = (document.body.textContent ?? '').split(WARNING_VI).join('')
      for (const word of FORBIDDEN) expect(text).not.toMatch(word)
      unmount()
    }
    current = overview({ cycleNo: 1, stage: 'assessment', records: [assessmentRecord()] })
    render(<DxJourneyPanel canRecord={false} />)
    expect(await screen.findByText('Mức HPDI-Mini (tự đánh giá)')).toBeInTheDocument()
    expect(screen.getByText(WARNING_VI)).toBeInTheDocument()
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
    const baseline = screen.getByLabelText(/Giá trị ban đầu/)
    expect(baseline).toBeDisabled()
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
    fireEvent.change(screen.getByLabelText('Điểm nghẽn'), { target: { value: 'Sai' } })
    fireEvent.change(screen.getByLabelText('Chỉ số đo'), { target: { value: 'Tỷ lệ' } })
    fireEvent.change(screen.getByLabelText('Đơn vị'), { target: { value: '%' } })
    fireEvent.change(screen.getByLabelText('Thời gian đo (ngày)'), { target: { value: '30' } })
    fireEvent.change(screen.getByLabelText('Nguồn số liệu'), { target: { value: 'Sổ' } })
    fireEvent.change(screen.getByLabelText('Loại số liệu'), { target: { value: 'real' } })
    fireEvent.change(screen.getByLabelText(/Giá trị ban đầu/), { target: { value: '12.5' } })
    fireEvent.change(screen.getByLabelText('Điều kiện dừng'), { target: { value: 'Dừng' } })
    fireEvent.change(screen.getByLabelText('Người bảo trợ'), { target: { value: 'u-2' } })
    fetchMock.mockResolvedValueOnce(respond(201, { data: painRecord() }))
    fireEvent.click(screen.getByRole('button', { name: 'Ghi điểm nghẽn' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ dataStatus: 'real', baselineValue: 12.5 })
  })

  test('a 201 reads the journey again and returns the focus to its heading', async () => {
    current = overview({ cycleNo: 1, stage: 'assessment', records: [assessmentRecord()] })
    render(<DxJourneyPanel canRecord />)
    await screen.findByRole('button', { name: 'Ghi điểm nghẽn' })
    fireEvent.change(screen.getByLabelText('Điểm nghẽn'), { target: { value: 'Sai' } })
    fireEvent.change(screen.getByLabelText('Chỉ số đo'), { target: { value: 'Tỷ lệ' } })
    fireEvent.change(screen.getByLabelText('Đơn vị'), { target: { value: '%' } })
    fireEvent.change(screen.getByLabelText('Thời gian đo (ngày)'), { target: { value: '30' } })
    fireEvent.change(screen.getByLabelText('Nguồn số liệu'), { target: { value: 'Sổ' } })
    fireEvent.change(screen.getByLabelText('Điều kiện dừng'), { target: { value: 'Dừng' } })
    fireEvent.change(screen.getByLabelText('Người bảo trợ'), { target: { value: 'u-2' } })
    current = overview({ cycleNo: 1, stage: 'pain', records: [assessmentRecord(), painRecord()] })
    fetchMock.mockResolvedValueOnce(respond(201, { data: painRecord() }))
    const before = fetchJsonMock.mock.calls.filter(([url]) => url === '/api/dx-journey').length
    fireEvent.click(screen.getByRole('button', { name: 'Ghi điểm nghẽn' }))
    await waitFor(() => expect(fetchJsonMock.mock.calls.filter(([url]) => url === '/api/dx-journey').length).toBeGreaterThan(before))
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Hành trình chuyển đổi số' })).toHaveFocus())
    expect(await screen.findByText(/chưa ghi được ở màn hình này/)).toBeInTheDocument()
  })

  test('JOURNEY_STAGE_NOT_ALLOWED is a plain sentence and the journey is read again', async () => {
    current = overview({ cycleNo: 1, stage: 'assessment', records: [assessmentRecord()] })
    render(<DxJourneyPanel canRecord />)
    await screen.findByRole('button', { name: 'Ghi điểm nghẽn' })
    fireEvent.change(screen.getByLabelText('Điểm nghẽn'), { target: { value: 'Sai' } })
    fireEvent.change(screen.getByLabelText('Chỉ số đo'), { target: { value: 'Tỷ lệ' } })
    fireEvent.change(screen.getByLabelText('Đơn vị'), { target: { value: '%' } })
    fireEvent.change(screen.getByLabelText('Thời gian đo (ngày)'), { target: { value: '30' } })
    fireEvent.change(screen.getByLabelText('Nguồn số liệu'), { target: { value: 'Sổ' } })
    fireEvent.change(screen.getByLabelText('Điều kiện dừng'), { target: { value: 'Dừng' } })
    fireEvent.change(screen.getByLabelText('Người bảo trợ'), { target: { value: 'u-2' } })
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
    fireEvent.change(screen.getByLabelText('Điểm nghẽn'), { target: { value: 'Sai lệch' } })
    fireEvent.change(screen.getByLabelText('Chỉ số đo'), { target: { value: 'Tỷ lệ' } })
    fireEvent.change(screen.getByLabelText('Đơn vị'), { target: { value: '%' } })
    fireEvent.change(screen.getByLabelText('Thời gian đo (ngày)'), { target: { value: '30' } })
    fireEvent.change(screen.getByLabelText('Nguồn số liệu'), { target: { value: 'Sổ' } })
    fireEvent.change(screen.getByLabelText('Điều kiện dừng'), { target: { value: 'Dừng' } })
    fireEvent.change(screen.getByLabelText('Người bảo trợ'), { target: { value: 'u-2' } })
    fetchMock.mockResolvedValueOnce(respond(422, { error: { code: 'SPONSOR_NOT_ELIGIBLE', message: 'x' } }))
    fireEvent.click(screen.getByRole('button', { name: 'Ghi điểm nghẽn' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Người bảo trợ phải là trưởng HTX')
    expect(screen.getByLabelText('Điểm nghẽn')).toHaveValue('Sai lệch')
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

  test('a quick win cannot be recorded here: the manager sees the plain line and no form', async () => {
    current = overview({ cycleNo: 1, stage: 'pain', records: [assessmentRecord(), painRecord()] })
    render(<DxJourneyPanel canRecord />)
    expect(await screen.findByText(/Bước Việc thắng nhanh chưa ghi được ở màn hình này/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Ghi/ })).not.toBeInTheDocument()
  })
})
