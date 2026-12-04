// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import { QuickNotesPanel } from '@/components/features/quick-notes/QuickNotesPanel'

const fetchMock = jest.fn()
global.fetch = fetchMock as never

// 17:30 UTC on 3 December is 00:30 on 4 December in Vietnam: "today" for the due day is 4 December whatever the browser's zone.
const NOW = new Date('2026-12-03T17:30:00Z')
const TO_TASK = '/api/workspace/notes/n1/to-task'

const note = (overrides: Record<string, unknown> = {}) => ({
  id: 'n1',
  content: 'Hỏi giá phân bón của đại lý',
  tags: [],
  triageState: 'inbox',
  linkedTaskId: null,
  dataStatus: 'real',
  createdAt: '2026-12-03T10:00:00Z',
  updatedAt: '2026-12-03T10:00:00Z',
  ...overrides,
})
const ok = (body: unknown, status = 200) => ({ ok: status < 300, status, json: async () => body })
const fail = (status: number, code: string) => ({ ok: false, status, json: async () => ({ error: { code, message: 'server text' } }) })

function route(to: () => unknown, notes: unknown[] = [note()]) {
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    if (url.startsWith('/api/workspace/notes?')) return Promise.resolve(ok({ data: { notes } }))
    if (url === TO_TASK && init?.method === 'POST') return Promise.resolve(to())
    throw new Error(`unrouted ${url}`)
  })
}

const toTaskCalls = () => fetchMock.mock.calls.filter(([url]) => url === TO_TASK)

async function openDialog() {
  const card = await screen.findByText('Hỏi giá phân bón của đại lý', { selector: 'p' })
  const opener = within(card.closest('article') as HTMLElement).getByRole('button', { name: 'Chuyển thành việc' })
  act(() => opener.focus())
  fireEvent.click(opener)
  return { opener, dialog: await screen.findByRole('dialog', { name: 'Chuyển thành việc' }) }
}

function fill(dialog: HTMLElement, values: { title?: string; priority?: string; due?: string; doneWhen?: string }) {
  if (values.title !== undefined) fireEvent.change(within(dialog).getByLabelText('Tên việc'), { target: { value: values.title } })
  if (values.priority !== undefined) fireEvent.click(within(dialog).getByLabelText(values.priority))
  if (values.due !== undefined) fireEvent.change(within(dialog).getByLabelText('Hạn làm'), { target: { value: values.due } })
  if (values.doneWhen !== undefined) fireEvent.change(within(dialog).getByLabelText('Xong khi'), { target: { value: values.doneWhen } })
}

const confirmButton = (dialog: HTMLElement) => within(dialog).getByRole('button', { name: 'Chuyển thành việc' })

/**
 * The browser's own zone must never decide a Vietnam answer. Setting the process zone does not work inside this Jest worker,
 * so instead every local-zone getter throws for the test's duration: code that reads the browser's zone fails on any machine.
 */
function forbidBrowserZone() {
  const names = ['getHours', 'getMinutes', 'getDate', 'getMonth', 'getFullYear', 'getDay', 'getTimezoneOffset', 'toLocaleDateString', 'toLocaleTimeString']
  for (const name of names) {
    jest.spyOn(Date.prototype, name as keyof Date).mockImplementation(() => {
      throw new Error(`browser zone read: ${name}`)
    })
  }
}

/** Formatters built without a time zone take one far from Vietnam: a browser-zone reading gives another answer here, on any machine. */
function browserZoneIntl(): () => void {
  const RealFormat = Intl.DateTimeFormat
  class BrowserZoneFormat extends RealFormat {
    constructor(locales?: string | string[], options?: Intl.DateTimeFormatOptions) {
      super(locales, options?.timeZone ? options : { ...options, timeZone: 'America/Los_Angeles' })
    }
  }
  Intl.DateTimeFormat = BrowserZoneFormat as typeof Intl.DateTimeFormat
  return () => {
    Intl.DateTimeFormat = RealFormat
  }
}

beforeEach(() => {
  fetchMock.mockReset()
  forbidBrowserZone()
})

afterEach(() => {
  jest.restoreAllMocks()
})

describe('note to task dialog', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW, advanceTimers: true })
  })
  afterEach(() => {
    jest.useRealTimers()
  })

  test('opens with four empty fields, the priority words of the contract, and the note shown for reference', async () => {
    route(() => ok({}))
    render(<QuickNotesPanel role="officer" />)
    const { dialog } = await openDialog()
    expect(within(dialog).getByLabelText('Tên việc')).toHaveValue('')
    expect(within(dialog).getByLabelText('Hạn làm')).toHaveValue('')
    expect(within(dialog).getByLabelText('Xong khi')).toHaveValue('')
    for (const label of ['Phải làm', 'Nên làm', 'Có thể làm', 'Chưa làm đợt này']) expect(within(dialog).getByLabelText(label)).not.toBeChecked()
    expect(within(dialog).getByText('Hỏi giá phân bón của đại lý', { selector: 'p' })).toBeInTheDocument()
    expect(within(dialog).queryByLabelText(/người nhận|giao cho/i)).not.toBeInTheDocument()
    expect(confirmButton(dialog)).toBeDisabled()
  })

  test('the due day may not be before today in Vietnam; the confirm button stays off until the form is valid', async () => {
    route(() => ok({}))
    render(<QuickNotesPanel role="officer" />)
    const { dialog } = await openDialog()
    fill(dialog, { title: 'Gọi đại lý', priority: 'Phải làm', doneWhen: 'Đã có báo giá' })
    expect(within(dialog).getByLabelText('Hạn làm')).toHaveAttribute('min', '2026-12-04')
    fill(dialog, { due: '2026-12-03' })
    expect(within(dialog).getByText('Hạn làm không được trước hôm nay.')).toBeInTheDocument()
    expect(confirmButton(dialog)).toBeDisabled()
    fill(dialog, { due: '2026-12-04' })
    expect(confirmButton(dialog)).toBeEnabled()
  })

  test('a valid form sends exactly the four fields, trimmed, and no note content', async () => {
    route(() => ok({ data: {} }, 201))
    render(<QuickNotesPanel role="officer" />)
    const { dialog } = await openDialog()
    fill(dialog, { title: '  Gọi đại lý  ', priority: 'Nên làm', due: '2026-12-10', doneWhen: '  Đã có báo giá  ' })
    fireEvent.click(confirmButton(dialog))
    await waitFor(() => expect(toTaskCalls()).toHaveLength(1))
    const [, init] = toTaskCalls()[0]
    expect(JSON.parse(String(init?.body))).toEqual({ title_vi: 'Gọi đại lý', priority: 'should', due_date: '2026-12-10', done_when_vi: 'Đã có báo giá' })
  })

  test('201 closes the dialog, reads the list again and offers the link to the tasks page', async () => {
    route(() => ok({ data: {} }, 201))
    render(<QuickNotesPanel role="officer" />)
    const { dialog, opener } = await openDialog()
    fill(dialog, { title: 'Gọi đại lý', priority: 'Phải làm', due: '2026-12-10', doneWhen: 'Có báo giá' })
    fireEvent.click(confirmButton(dialog))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByRole('status')).toHaveTextContent('Đã chuyển thành việc của bạn.')
    expect(screen.getByRole('link', { name: 'Mở việc của tôi' })).toHaveAttribute('href', '/officer/tasks')
    expect(fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/workspace/notes?')).length).toBeGreaterThan(1)
    expect(opener).toBeInTheDocument()
  })

  test('200 (the note was already converted) closes the dialog the same way', async () => {
    route(() => ok({ data: {} }, 200))
    render(<QuickNotesPanel role="officer" />)
    const { dialog } = await openDialog()
    fill(dialog, { title: 'Gọi đại lý', priority: 'Phải làm', due: '2026-12-10', doneWhen: 'Có báo giá' })
    fireEvent.click(confirmButton(dialog))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByRole('link', { name: 'Mở việc của tôi' })).toBeInTheDocument()
  })

  test('409 in progress keeps the dialog and the typed values', async () => {
    route(() => fail(409, 'NOTE_TO_TASK_IN_PROGRESS'))
    render(<QuickNotesPanel role="officer" />)
    const { dialog } = await openDialog()
    fill(dialog, { title: 'Gọi đại lý', priority: 'Phải làm', due: '2026-12-10', doneWhen: 'Có báo giá' })
    fireEvent.click(confirmButton(dialog))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Việc đang được tạo, vui lòng thử lại sau ít phút.')
    expect(within(dialog).getByLabelText('Tên việc')).toHaveValue('Gọi đại lý')
    expect(within(dialog).getByLabelText('Phải làm')).toBeChecked()
    expect(within(dialog).getByLabelText('Hạn làm')).toHaveValue('2026-12-10')
    expect(within(dialog).getByLabelText('Xong khi')).toHaveValue('Có báo giá')
  })

  test('422 NOTE_ARCHIVED and 400 are plain sentences and keep the values', async () => {
    route(() => fail(422, 'NOTE_ARCHIVED'))
    render(<QuickNotesPanel role="officer" />)
    const { dialog } = await openDialog()
    fill(dialog, { title: 'Gọi đại lý', priority: 'Phải làm', due: '2026-12-10', doneWhen: 'Có báo giá' })
    fireEvent.click(confirmButton(dialog))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Ghi chú đã lưu trữ, không chuyển thành việc được.')
    expect(within(dialog).getByLabelText('Tên việc')).toHaveValue('Gọi đại lý')

    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url === TO_TASK && init?.method === 'POST') return Promise.resolve(fail(400, 'VALIDATION_ERROR'))
      return Promise.resolve(ok({ data: { notes: [note()] } }))
    })
    fireEvent.click(confirmButton(dialog))
    expect(await within(dialog).findByText('Tên việc, hạn làm hoặc "Xong khi" chưa hợp lệ. Hạn làm không được trước hôm nay theo giờ Việt Nam; vui lòng kiểm tra lại.')).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Xong khi')).toHaveValue('Có báo giá')
  })

  test('closing with Hủy returns focus to the button that opened it', async () => {
    route(() => ok({}))
    render(<QuickNotesPanel role="officer" />)
    const { dialog, opener } = await openDialog()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hủy' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(opener).toHaveFocus()
    expect(toTaskCalls()).toHaveLength(0)
  })
  test('the due-day hint and the confirm button follow the Vietnam day, not the browser zone', async () => {
    route(() => ok({}))
    render(<QuickNotesPanel role="officer" />)
    const { dialog } = await openDialog()
    fill(dialog, { title: 'Gọi đại lý', priority: 'Phải làm', doneWhen: 'Có báo giá', due: '2026-12-03' })
    expect(within(dialog).getByText('Hạn làm không được trước hôm nay.')).toBeInTheDocument()
    expect(confirmButton(dialog)).toBeDisabled()
  })

  test('a 400 shows the dialog sentence about the name, the day and "Xong khi", and reads today again', async () => {
    route(() => fail(400, 'VALIDATION_ERROR'))
    render(<QuickNotesPanel role="officer" />)
    const { dialog } = await openDialog()
    fill(dialog, { title: 'Gọi đại lý', priority: 'Phải làm', due: '2026-12-10', doneWhen: 'Có báo giá' })
    // The dialog stayed open past Vietnam midnight: 00:30 on 6 December in Vietnam.
    jest.setSystemTime(new Date('2026-12-05T17:30:00Z'))
    fireEvent.click(confirmButton(dialog))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Tên việc, hạn làm hoặc "Xong khi" chưa hợp lệ.')
    expect(within(dialog).getByRole('alert')).not.toHaveTextContent('độ dài ghi chú')
    expect(within(dialog).getByLabelText('Hạn làm')).toHaveAttribute('min', '2026-12-06')
    expect(within(dialog).getByLabelText('Tên việc')).toHaveValue('Gọi đại lý')
  })

  test('a title over 120 characters and "Xong khi" over 300 each say so, and block the confirm button', async () => {
    route(() => ok({}))
    render(<QuickNotesPanel role="officer" />)
    const { dialog } = await openDialog()
    fill(dialog, { title: 'a'.repeat(121), priority: 'Phải làm', due: '2026-12-10', doneWhen: 'Có báo giá' })
    expect(within(dialog).getByText('Tên việc tối đa 120 ký tự.')).toBeInTheDocument()
    expect(confirmButton(dialog)).toBeDisabled()
    fill(dialog, { title: 'Gọi đại lý', doneWhen: 'b'.repeat(301) })
    expect(within(dialog).getByText('"Xong khi" tối đa 300 ký tự.')).toBeInTheDocument()
    expect(confirmButton(dialog)).toBeDisabled()
  })

  test('the dialog says the task is visible to the cooperative manager', async () => {
    route(() => ok({}))
    render(<QuickNotesPanel role="officer" />)
    const { dialog } = await openDialog()
    expect(within(dialog).getByText('Việc tạo ra nằm trong danh sách việc của HTX; trưởng HTX xem được.')).toBeInTheDocument()
  })

  test('two submits in the same tick send one request', async () => {
    let answer: (value: unknown) => void = () => undefined
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url.startsWith('/api/workspace/notes?')) return Promise.resolve(ok({ data: { notes: [note()] } }))
      if (url === TO_TASK && init?.method === 'POST') return new Promise((resolve) => (answer = resolve))
      throw new Error(`unrouted ${url}`)
    })
    render(<QuickNotesPanel role="officer" />)
    const { dialog } = await openDialog()
    fill(dialog, { title: 'Gọi đại lý', priority: 'Phải làm', due: '2026-12-10', doneWhen: 'Có báo giá' })
    const form = dialog.querySelector('form') as HTMLFormElement
    fireEvent.submit(form)
    fireEvent.submit(form)
    expect(toTaskCalls()).toHaveLength(1)
    await act(async () => answer(ok({ data: {} }, 201)))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  test('Escape, the close button and the backdrop do nothing while the request is in flight; then the success closes and re-reads', async () => {
    let answer: (value: unknown) => void = () => undefined
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url.startsWith('/api/workspace/notes?')) return Promise.resolve(ok({ data: { notes: [note()] } }))
      if (url === TO_TASK && init?.method === 'POST') return new Promise((resolve) => (answer = resolve))
      throw new Error(`unrouted ${url}`)
    })
    render(<QuickNotesPanel role="officer" />)
    const { dialog } = await openDialog()
    fill(dialog, { title: 'Gọi đại lý', priority: 'Phải làm', due: '2026-12-10', doneWhen: 'Có báo giá' })
    fireEvent.click(confirmButton(dialog))
    await waitFor(() => expect(toTaskCalls()).toHaveLength(1))
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Đóng' }))
    fireEvent.click(dialog.parentElement as HTMLElement)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    const readsBefore = fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/workspace/notes?')).length
    await act(async () => answer(ok({ data: {} }, 201)))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/api/workspace/notes?')).length).toBeGreaterThan(readsBefore)
    expect(screen.getByRole('status')).toHaveTextContent('Đã chuyển thành việc của bạn.')
  })

  test('after success the focus goes to the status line, not to the body', async () => {
    route(() => ok({}, 201))
    render(<QuickNotesPanel role="officer" />)
    const { dialog } = await openDialog()
    fill(dialog, { title: 'Gọi đại lý', priority: 'Phải làm', due: '2026-12-10', doneWhen: 'Có báo giá' })
    fireEvent.click(confirmButton(dialog))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByRole('status')).toHaveFocus()
  })
  test('a policy block answers with its own Vietnamese reason', async () => {
    route(() => ({ ok: false, status: 400, json: async () => ({ error: { code: 'POLICY_BLOCKED', message: 'Vai trò này không được tạo việc từ ghi chú.' } }) }))
    render(<QuickNotesPanel role="officer" />)
    const { dialog } = await openDialog()
    fill(dialog, { title: 'Gọi đại lý', priority: 'Phải làm', due: '2026-12-10', doneWhen: 'Có báo giá' })
    fireEvent.click(confirmButton(dialog))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Vai trò này không được tạo việc từ ghi chú.')
    expect(within(dialog).getByLabelText('Tên việc')).toHaveValue('Gọi đại lý')
  })

  test('a database 400 shows the refusal sentence, not its English text', async () => {
    route(() => ({ ok: false, status: 400, json: async () => ({ error: { code: 'DATABASE_ERROR', message: 'Database Error' } }) }))
    render(<QuickNotesPanel role="officer" />)
    const { dialog } = await openDialog()
    fill(dialog, { title: 'Gọi đại lý', priority: 'Phải làm', due: '2026-12-10', doneWhen: 'Có báo giá' })
    fireEvent.click(confirmButton(dialog))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Không thực hiện được. Vui lòng thử lại sau.')
  })

  test('a 400 with neither a message nor a known code shows the refusal sentence', async () => {
    route(() => ({ ok: false, status: 400, json: async () => ({}) }))
    render(<QuickNotesPanel role="officer" />)
    const { dialog } = await openDialog()
    fill(dialog, { title: 'Gọi đại lý', priority: 'Phải làm', due: '2026-12-10', doneWhen: 'Có báo giá' })
    fireEvent.click(confirmButton(dialog))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Không thực hiện được. Vui lòng thử lại sau.')
  })

  test('a 404 after a conversion does not keep the link to the tasks page', async () => {
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url.startsWith('/api/workspace/notes?')) return Promise.resolve(ok({ data: { notes: [note(), note({ id: 'n2', content: 'Ghi chú thứ hai' })] } }))
      if (url === TO_TASK && init?.method === 'POST') return Promise.resolve(ok({ data: {} }, 201))
      if (url === '/api/workspace/notes/n2' && init?.method === 'PATCH') return Promise.resolve(fail(404, 'NOT_FOUND'))
      throw new Error(`unrouted ${url}`)
    })
    render(<QuickNotesPanel role="officer" />)
    const { dialog } = await openDialog()
    fill(dialog, { title: 'Gọi đại lý', priority: 'Phải làm', due: '2026-12-10', doneWhen: 'Có báo giá' })
    fireEvent.click(confirmButton(dialog))
    expect(await screen.findByRole('link', { name: 'Mở việc của tôi' })).toBeInTheDocument()
    const second = (await screen.findByText('Ghi chú thứ hai', { selector: 'p' })).closest('article') as HTMLElement
    fireEvent.change(within(second).getByRole('combobox', { name: 'Đổi trạng thái' }), { target: { value: 'triaged' } })
    expect(await screen.findByText('Không tìm thấy ghi chú. Danh sách đã được tải lại.')).toBeInTheDocument()
    expect(within(screen.getByRole('status')).queryByRole('link')).toBeNull()
  })

  test('the Vietnam day is never read through a browser-zone formatter', async () => {
    const restore = browserZoneIntl()
    try {
      route(() => ok({}))
      render(<QuickNotesPanel role="officer" />)
      const { dialog } = await openDialog()
      fill(dialog, { title: 'Gọi đại lý', priority: 'Phải làm', doneWhen: 'Có báo giá', due: '2026-12-03' })
      expect(within(dialog).getByText('Hạn làm không được trước hôm nay.')).toBeInTheDocument()
    } finally {
      restore()
    }
  })
})
