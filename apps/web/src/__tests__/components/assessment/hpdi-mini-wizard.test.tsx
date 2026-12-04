// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Only the network (fetch) and the router are replaced; the card, the dialog and the review table are the real components.
import { render, screen, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import userEvent from '@testing-library/user-event'
import fs from 'fs'
import path from 'path'
import type { HpdiMiniDraftView, HpdiMiniStateView } from '@/application/hpdi/hpdi-mini-views'
import { HpdiMiniCard } from '@/components/features/assessment/HpdiMiniCard'

const mockRefresh = jest.fn()
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }))

const ASSESSMENT = 'asm-1'
const PATH = `/api/assessments/hpdi-mini/${ASSESSMENT}`

const draft = (overrides: Partial<HpdiMiniDraftView> = {}): HpdiMiniDraftView => ({
  assessmentId: ASSESSMENT,
  rowVersion: 3,
  startedAt: '2026-12-01T00:00:00.000Z',
  answeredRoles: [],
  respondentCount: 0,
  myAnswers: null,
  ...overrides,
})

const state = (overrides: Partial<HpdiMiniStateView>): HpdiMiniStateView => ({
  role: 'manager',
  canStart: false,
  canSubmit: false,
  canExport: false,
  draft: null,
  latest: null,
  full: { available: false, catalogMethodId: 'dti-axis-agri@0.1.0', reasonVi: '' },
  ...overrides,
})

const respondentState = () => state({ canStart: false, draft: draft() })
const reviewerState = () =>
  state({
    canSubmit: true,
    draft: draft({
      answeredRoles: ['manager', 'officer'],
      respondentCount: 2,
      myAnswers: null,
      responses: [
        { role: 'manager', answers: { P: 20, D: 10, I: 10 }, answeredAt: '2026-12-02T01:00:00.000Z', mine: false },
        { role: 'officer', answers: { P: 10, D: 10, I: 30 }, answeredAt: '2026-12-02T02:00:00.000Z', mine: false },
      ],
      disagreement: { P: 10, D: 0, I: 20 },
    }),
  })

/** A fetch answer: ok with no body, or a failure with the error envelope the routes send. */
const reply = (status: number, code?: string) =>
  Promise.resolve({ ok: status < 400, status, json: async () => (code ? { error: { code, message: 'x' } } : {}) } as unknown as Response)

const fetchMock = jest.fn()
beforeEach(() => {
  jest.clearAllMocks()
  fetchMock.mockImplementation(() => reply(201))
  global.fetch = fetchMock as unknown as typeof fetch
})

const sentBody = (call: number) => JSON.parse((fetchMock.mock.calls[call][1] as RequestInit).body as string)
const sentMethod = (call: number) => (fetchMock.mock.calls[call][1] as RequestInit).method

/** Picks one value for one axis, inside that axis's own group (the same wording can appear on several axes). */
async function pick(dialog: HTMLElement, axis: 'P' | 'D' | 'I', label: string) {
  const user = userEvent.setup()
  const group = within(dialog).getByRole('group', { name: `Câu ${axis}` })
  await user.click(within(group).getByRole('radio', { name: label }))
}

async function openAnswer(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Trả lời tự đánh giá' }))
  return screen.getByRole('dialog')
}

describe('HPDI-Mini answer dialog and review table', () => {
  it('submit disabled until 3/3', async () => {
    const user = userEvent.setup()
    render(<HpdiMiniCard state={respondentState()} />)
    const dialog = await openAnswer(user)
    const submit = within(dialog).getByRole('button', { name: 'Gửi câu trả lời' })
    expect(submit).toBeDisabled()
    await user.click(within(dialog).getAllByRole('radio')[2]) // P 20
    await user.click(within(dialog).getAllByRole('radio')[5]) // D 10
    expect(submit).toBeDisabled()
    expect(within(dialog).getByText('2/3 câu')).toBeInTheDocument()
    await user.click(within(dialog).getAllByRole('radio')[9]) // I 10
    expect(submit).toBeEnabled()
    expect(within(dialog).getByText('Xem trước, chưa lưu')).toBeInTheDocument()
    expect(within(dialog).getByText('H 60 · Mức 2')).toBeInTheDocument()
  })

  it('answer outside the options cannot be produced', async () => {
    const user = userEvent.setup()
    render(<HpdiMiniCard state={respondentState()} />)
    const dialog = await openAnswer(user)
    // Every control in the dialog is a radio with one of the four allowed values per axis; there is no free input.
    expect(within(dialog).queryAllByRole('textbox')).toHaveLength(0)
    expect(within(dialog).queryAllByRole('spinbutton')).toHaveLength(0)
    const radios = within(dialog).getAllByRole('radio') as HTMLInputElement[]
    expect(radios).toHaveLength(12)
    expect(radios.map(radio => radio.value)).toEqual(['0', '10', '20', '30', '0', '10', '20', '30', '0', '10', '20', '30'])
    await user.click(radios[0])
    await user.click(radios[4])
    await user.click(radios[8])
    await user.click(within(dialog).getByRole('button', { name: 'Gửi câu trả lời' }))
    expect(sentBody(0)).toEqual({ P: 0, D: 0, I: 0 })
  })

  it('respondent payload {P,D,I} only', async () => {
    const user = userEvent.setup()
    render(<HpdiMiniCard state={respondentState()} />)
    const dialog = await openAnswer(user)
    await user.click(within(dialog).getAllByRole('radio')[2]) // P 20
    await user.click(within(dialog).getAllByRole('radio')[5]) // D 10
    await user.click(within(dialog).getAllByRole('radio')[9]) // I 10
    await user.click(within(dialog).getByRole('button', { name: 'Gửi câu trả lời' }))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe(`${PATH}/response`)
    expect(sentMethod(0)).toBe('PUT')
    expect(sentBody(0)).toEqual({ P: 20, D: 10, I: 10 })
  })

  it('reviewer sees responses, picks final, sends rowVersion', async () => {
    const user = userEvent.setup()
    render(<HpdiMiniCard state={reviewerState()} />)
    await user.click(screen.getByRole('button', { name: 'Xem và chốt kết quả' }))
    const dialog = screen.getByRole('dialog')
    // Each role's answers side by side; roles only, and the disagreement of 20 points or more is marked in text.
    const table = within(dialog).getByRole('table')
    expect(within(table).getByRole('rowheader', { name: 'Quản lý' })).toBeInTheDocument()
    expect(within(table).getByRole('rowheader', { name: 'Cán bộ' })).toBeInTheDocument()
    expect(within(dialog).getByText('Lệch lớn: 20 điểm')).toBeInTheDocument()
    expect(dialog.textContent).not.toMatch(/trung bình|user|userId/i)
    expect(within(dialog).queryByText('Mẫu ít: chỉ 1 vai trả lời')).not.toBeInTheDocument()
    // The manager picks each axis; nothing is pre-filled from an average.
    const submit = within(dialog).getByRole('button', { name: 'Chốt kết quả' })
    expect(submit).toBeDisabled()
    await pick(dialog, 'P', 'Công cụ điện tử cơ bản (10): Cán bộ')
    await pick(dialog, 'D', 'Vài giờ (10): Quản lý, Cán bộ')
    expect(submit).toBeDisabled()
    await pick(dialog, 'I', 'Agentic tự hành (30): Cán bộ')
    await user.click(submit)
    expect(fetchMock.mock.calls[0][0]).toBe(`${PATH}/submit`)
    expect(sentMethod(0)).toBe('POST')
    expect(sentBody(0)).toEqual({ P: 10, D: 10, I: 30, rowVersion: 3 })
  })

  it('two roles with one answer give one radio naming both roles', async () => {
    const user = userEvent.setup()
    render(<HpdiMiniCard state={reviewerState()} />)
    await user.click(screen.getByRole('button', { name: 'Xem và chốt kết quả' }))
    const group = within(screen.getByRole('dialog')).getByRole('group', { name: 'Câu D' })
    const radios = within(group).getAllByRole('radio')
    expect(radios).toHaveLength(1)
    expect(within(group).getByRole('radio', { name: 'Vài giờ (10): Quản lý, Cán bộ' })).toBeInTheDocument()
  })

  it('the radio the manager clicks is the one that is checked', async () => {
    const user = userEvent.setup()
    render(<HpdiMiniCard state={reviewerState()} />)
    await user.click(screen.getByRole('button', { name: 'Xem và chốt kết quả' }))
    const dialog = screen.getByRole('dialog')
    await pick(dialog, 'P', 'Phần mềm rời, cảnh báo có thể bỏ qua (20): Quản lý')
    const group = within(dialog).getByRole('group', { name: 'Câu P' })
    expect(within(group).getByRole('radio', { name: 'Phần mềm rời, cảnh báo có thể bỏ qua (20): Quản lý' })).toBeChecked()
    expect(within(group).getByRole('radio', { name: 'Công cụ điện tử cơ bản (10): Cán bộ' })).not.toBeChecked()
  })

  it('two respondents of one role render without a duplicate key warning', async () => {
    const user = userEvent.setup()
    const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    const twoManagers = state({
      canSubmit: true,
      draft: draft({
        answeredRoles: ['manager'],
        respondentCount: 2,
        responses: [
          { role: 'manager', answers: { P: 10, D: 10, I: 10 }, answeredAt: '2026-12-02T01:00:00.000Z', mine: false },
          { role: 'manager', answers: { P: 20, D: 10, I: 10 }, answeredAt: '2026-12-02T02:00:00.000Z', mine: false },
        ],
      }),
    })
    render(<HpdiMiniCard state={twoManagers} />)
    await user.click(screen.getByRole('button', { name: 'Xem và chốt kết quả' }))
    const table = within(screen.getByRole('dialog')).getByRole('table')
    expect(within(table).getAllByRole('rowheader', { name: 'Quản lý' })).toHaveLength(2)
    expect(errors.mock.calls.some(args => String(args[0]).includes('same key'))).toBe(false)
    errors.mockRestore()
  })

  it('table shows the wording with the value for each of the three axes', async () => {
    const user = userEvent.setup()
    render(<HpdiMiniCard state={reviewerState()} />)
    await user.click(screen.getByRole('button', { name: 'Xem và chốt kết quả' }))
    const table = within(screen.getByRole('dialog')).getByRole('table')
    const manager = within(table).getByRole('rowheader', { name: 'Quản lý' }).closest('tr') as HTMLElement
    const officer = within(table).getByRole('rowheader', { name: 'Cán bộ' }).closest('tr') as HTMLElement
    expect(within(manager).getAllByRole('cell').map(cell => cell.textContent)).toEqual([
      'Phần mềm rời, cảnh báo có thể bỏ qua (20)',
      'Vài giờ (10)',
      'Tự động theo quy tắc (10)',
    ])
    expect(within(officer).getAllByRole('cell').map(cell => cell.textContent)).toEqual([
      'Công cụ điện tử cơ bản (10)',
      'Vài giờ (10)',
      'Agentic tự hành (30)',
    ])
  })

  it('a respondent who answered sees their own answers checked', async () => {
    const user = userEvent.setup()
    render(
      <HpdiMiniCard
        state={state({ canStart: false, draft: draft({ myAnswers: { P: 20, D: 10, I: 30 } }) })}
      />,
    )
    const dialog = await openAnswer(user)
    expect(within(dialog).getByRole('radio', { name: 'Phần mềm rời, cảnh báo có thể bỏ qua' })).toBeChecked()
    expect(within(dialog).getByRole('radio', { name: 'Vài giờ' })).toBeChecked()
    expect(within(dialog).getByRole('radio', { name: 'Agentic tự hành' })).toBeChecked()
    // Re-saving sends the changed answer, not the stored one.
    await user.click(within(dialog).getByRole('radio', { name: 'Tự động theo quy tắc' }))
    await user.click(within(dialog).getByRole('button', { name: 'Gửi câu trả lời' }))
    expect(sentMethod(0)).toBe('PUT')
    expect(sentBody(0)).toEqual({ P: 20, D: 10, I: 10 })
  })

  it('409 reload path', async () => {
    const user = userEvent.setup()
    fetchMock.mockImplementation(() => reply(409, 'STALE_ROW_VERSION'))
    render(<HpdiMiniCard state={reviewerState()} />)
    await user.click(screen.getByRole('button', { name: 'Xem và chốt kết quả' }))
    const dialog = screen.getByRole('dialog')
    await pick(dialog, 'P', 'Công cụ điện tử cơ bản (10): Cán bộ')
    await pick(dialog, 'D', 'Vài giờ (10): Quản lý, Cán bộ')
    await pick(dialog, 'I', 'Agentic tự hành (30): Cán bộ')
    await user.click(within(dialog).getByRole('button', { name: 'Chốt kết quả' }))
    const live = within(dialog).getByText('Có câu trả lời mới, xem lại trước khi chốt')
    expect(live).toHaveAttribute('aria-live', 'polite')
    expect(mockRefresh).toHaveBeenCalled()
    expect(dialog.textContent).not.toMatch(/STALE_ROW_VERSION|409/)
    // The picks were made on the old table: none stays checked and the submit is disabled again.
    expect(within(dialog).getAllByRole('radio').some(radio => (radio as HTMLInputElement).checked)).toBe(false)
    expect(within(dialog).getByRole('button', { name: 'Chốt kết quả' })).toBeDisabled()
  })

  it('after ASSESSMENT_CLOSED the dialog is gone and the sentence sits in a live region on the card', async () => {
    const user = userEvent.setup()
    fetchMock.mockImplementation(() => reply(409, 'ASSESSMENT_CLOSED'))
    render(<HpdiMiniCard state={reviewerState()} />)
    await user.click(screen.getByRole('button', { name: 'Xem và chốt kết quả' }))
    const dialog = screen.getByRole('dialog')
    await pick(dialog, 'P', 'Công cụ điện tử cơ bản (10): Cán bộ')
    await pick(dialog, 'D', 'Vài giờ (10): Quản lý, Cán bộ')
    await pick(dialog, 'I', 'Agentic tự hành (30): Cán bộ')
    await user.click(within(dialog).getByRole('button', { name: 'Chốt kết quả' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    const sentence = await screen.findByText('Lần tự đánh giá này đã được chốt, không sửa được nữa.')
    expect(sentence.closest('[aria-live]')).toHaveAttribute('aria-live', 'polite')
    expect(document.body.textContent).not.toContain('ASSESSMENT_CLOSED')
  })

  it.each([
    ['ASSESSMENT_COLLECTING', 'Đã có một lần tự đánh giá đang thu ý kiến.'],
    ['ASSESSMENT_SUPERSEDED', 'Kết quả mới nhất vừa thay đổi. Tải lại trang rồi thử lại.'],
    ['ASSESSMENT_NO_RESPONSE', 'Chưa có câu trả lời nào để chốt.'],
    ['VALIDATION_ERROR', 'Chưa lưu được, thử lại sau.'],
  ])('shows one plain sentence for %s inside the dialog and never the code', async (code, sentence) => {
    const user = userEvent.setup()
    fetchMock.mockImplementation(() => reply(code === 'VALIDATION_ERROR' ? 400 : 409, code))
    render(<HpdiMiniCard state={respondentState()} />)
    const dialog = await openAnswer(user)
    for (const index of [2, 5, 9]) await user.click(within(dialog).getAllByRole('radio')[index])
    await user.click(within(dialog).getByRole('button', { name: 'Gửi câu trả lời' }))
    expect(await within(dialog).findByText(sentence)).toBeInTheDocument()
    expect(dialog.textContent).not.toContain(code)
  })

  it('a double click on submit sends one request', async () => {
    const user = userEvent.setup()
    let release: (value: Response) => void = () => undefined
    fetchMock.mockImplementation(() => new Promise<Response>(resolve => { release = resolve }))
    render(<HpdiMiniCard state={respondentState()} />)
    const dialog = await openAnswer(user)
    for (const index of [2, 5, 9]) await user.click(within(dialog).getAllByRole('radio')[index])
    const submit = within(dialog).getByRole('button', { name: 'Gửi câu trả lời' })
    await user.dblClick(submit)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    release({ ok: true, status: 201, json: async () => ({}) } as unknown as Response)
  })

  it('start posts once to the collection route and refreshes the card', async () => {
    const user = userEvent.setup()
    render(<HpdiMiniCard state={state({ canStart: true })} />)
    await user.click(screen.getByRole('button', { name: 'Bắt đầu tự đánh giá' }))
    expect(fetchMock.mock.calls[0][0]).toBe('/api/assessments/hpdi-mini')
    expect(sentMethod(0)).toBe('POST')
    expect(sentBody(0)).toEqual({})
    expect(mockRefresh).toHaveBeenCalled()
  })

  it('Esc closes; focus returns to the trigger', async () => {
    const user = userEvent.setup()
    render(<HpdiMiniCard state={respondentState()} />)
    const trigger = screen.getByRole('button', { name: 'Trả lời tự đánh giá' })
    await user.click(trigger)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
  })

  it('close button ≥ 44px (class check)', async () => {
    const user = userEvent.setup()
    render(<HpdiMiniCard state={respondentState()} />)
    const dialog = await openAnswer(user)
    const close = within(dialog).getByRole('button', { name: 'Đóng' })
    expect(close.className).toMatch(/closeButton/)
    const css = fs.readFileSync(path.resolve(__dirname, '../../../components/ui/Modal/Modal.module.css'), 'utf8')
    const block = css.slice(css.indexOf('.closeButton {'), css.indexOf('}', css.indexOf('.closeButton {')))
    expect(block).toMatch(/min-width:\s*44px/)
    expect(block).toMatch(/min-height:\s*44px/)
  })
})
