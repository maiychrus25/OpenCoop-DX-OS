// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import { QuickNotesPanel } from '@/components/features/quick-notes/QuickNotesPanel'

const fetchMock = jest.fn()
global.fetch = fetchMock as never

const note = (overrides: Record<string, unknown> = {}) => ({
  id: 'n1',
  content: 'Hỏi giá phân bón',
  tags: ['vật tư'],
  triageState: 'inbox',
  linkedTaskId: null,
  dataStatus: 'real',
  createdAt: '2026-12-03T10:00:00Z',
  updatedAt: '2026-12-03T17:30:00Z',
  ...overrides,
})

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })
const fail = (status: number, code: string) => ({ ok: false, status, json: async () => ({ error: { code, message: 'server text' } }) })
const listOk = (notes: unknown[]) => ok({ data: { notes } })

/** Routes the notes API calls by method and path; anything not routed is a test failure. */
function api(routes: Record<string, (init?: RequestInit) => unknown>) {
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${url.split('?')[0]}`
    const route = routes[key]
    if (!route) throw new Error(`unrouted ${key} ${url}`)
    return Promise.resolve(route(init))
  })
}

const bodyOf = (init?: RequestInit) => JSON.parse(String(init?.body))

const calls = (method: string, path: string) => fetchMock.mock.calls.filter(([url, init]) => (init?.method ?? 'GET') === method && String(url).split('?')[0] === path)

beforeEach(() => {
  fetchMock.mockReset()
})

describe('QuickNotesPanel: reading the list', () => {
  test('asks for the default view without a state, 50 per page, newest first as returned', async () => {
    api({ 'GET /api/workspace/notes': () => listOk([note({ id: 'a', content: 'Mới nhất' }), note({ id: 'b', content: 'Cũ hơn' })]) })
    render(<QuickNotesPanel role="manager" />)
    expect(await screen.findByText('Mới nhất')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/workspace/notes?limit=50&offset=0', undefined)
    const texts = screen.getAllByText(/Hỏi giá|Mới nhất|Cũ hơn/).map((el) => el.textContent)
    expect(texts).toEqual(['Mới nhất', 'Cũ hơn'])
  })

  test('a chosen state goes in the query; each view has its own calm empty line', async () => {
    api({ 'GET /api/workspace/notes': () => listOk([]) })
    render(<QuickNotesPanel role="officer" />)
    expect(await screen.findByText('Chưa có ghi chú nào. Ghi lại việc cần nhớ ở ô phía trên.')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Trạng thái'), { target: { value: 'waiting' } })
    expect(await screen.findByText('Không có ghi chú đang chờ.')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenLastCalledWith('/api/workspace/notes?state=waiting&limit=50&offset=0', undefined)
    fireEvent.change(screen.getByLabelText('Trạng thái'), { target: { value: 'archived' } })
    expect(await screen.findByText('Chưa có ghi chú nào được lưu trữ.')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenLastCalledWith('/api/workspace/notes?state=archived&limit=50&offset=0', undefined)
  })

  test('shows loading, then an error with a retry', async () => {
    fetchMock.mockRejectedValueOnce(new Error('network'))
    fetchMock.mockResolvedValueOnce(listOk([note({ content: 'Sau khi thử lại' })]))
    render(<QuickNotesPanel role="accountant" />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Không thể tải ghi chú')
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    expect(await screen.findByText('Sau khi thử lại')).toBeInTheDocument()
  })

  test('"Xem thêm" loads from offset 50 and disappears after a short page', async () => {
    const full = Array.from({ length: 50 }, (_, i) => note({ id: `p1-${i}`, content: `Ghi chú ${i}` }))
    let page = 0
    api({ 'GET /api/workspace/notes': () => (page++ === 0 ? listOk(full) : listOk([note({ id: 'p2', content: 'Trang hai' })])) })
    render(<QuickNotesPanel role="manager" />)
    fireEvent.click(await screen.findByText('Xem thêm'))
    expect(await screen.findByText('Trang hai')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenLastCalledWith('/api/workspace/notes?limit=50&offset=50', undefined)
    expect(screen.queryByText('Xem thêm')).not.toBeInTheDocument()
  })

  test('"Xem thêm" asks from the number of notes on screen: after two full pages the offset is 100', async () => {
    const pageOf = (prefix: string, size: number) => Array.from({ length: size }, (_, i) => note({ id: `${prefix}-${i}`, content: `${prefix} ${i}` }))
    const pages = [pageOf('a', 50), pageOf('b', 50), pageOf('c', 3)]
    api({ 'GET /api/workspace/notes': () => listOk(pages.shift() ?? []) })
    render(<QuickNotesPanel role="manager" />)
    fireEvent.click(await screen.findByText('Xem thêm'))
    expect(await screen.findByText('b 49', { selector: 'p' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByText('Xem thêm').closest('button')).toBeEnabled())
    fireEvent.click(screen.getByText('Xem thêm'))
    expect(await screen.findByText('c 2', { selector: 'p' })).toBeInTheDocument()
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/api/workspace/notes?limit=50&offset=0',
      '/api/workspace/notes?limit=50&offset=50',
      '/api/workspace/notes?limit=50&offset=100',
    ])
    expect(screen.queryByText('Xem thêm')).not.toBeInTheDocument()
  })

  test('a page that arrives after the filter changed is dropped: no rows, no "Xem thêm" from it', async () => {
    const firstPage = Array.from({ length: 50 }, (_, i) => note({ id: `f${i}`, content: `Mặc định ${i}` }))
    const latePage = Array.from({ length: 50 }, (_, i) => note({ id: `late${i}`, content: `Trang trễ ${i}` }))
    let answerLate: (value: unknown) => void = () => undefined
    fetchMock.mockImplementation((url: string) => {
      if (url === '/api/workspace/notes?limit=50&offset=0') return Promise.resolve(listOk(firstPage))
      if (url === '/api/workspace/notes?limit=50&offset=50') return new Promise((resolve) => (answerLate = resolve))
      if (url === '/api/workspace/notes?state=archived&limit=50&offset=0') return Promise.resolve(listOk([note({ id: 'arch', content: 'Đã lưu trữ một' })]))
      throw new Error(`unrouted ${url}`)
    })
    render(<QuickNotesPanel role="manager" />)
    fireEvent.click(await screen.findByText('Xem thêm'))
    fireEvent.change(screen.getByLabelText('Trạng thái'), { target: { value: 'archived' } })
    expect(await screen.findByText('Đã lưu trữ một', { selector: 'p' })).toBeInTheDocument()
    await act(async () => answerLate(listOk(latePage)))
    expect(screen.queryByText('Trang trễ 0', { selector: 'p' })).not.toBeInTheDocument()
    expect(screen.queryByText('Xem thêm')).not.toBeInTheDocument()
    expect(document.querySelectorAll('article')).toHaveLength(1)
  })

  test('a converted note offers its tasks link, no state change and no archive, but its text can be edited', async () => {
    api({ 'GET /api/workspace/notes': () => listOk([note({ id: 'c1', triageState: 'converted', content: 'Ghi chú đã thành việc' })]) })
    render(<QuickNotesPanel role="manager" />)
    await screen.findByText('Ghi chú đã thành việc')
    expect(screen.getByRole('link', { name: 'Mở việc của tôi' })).toHaveAttribute('href', '/manager/tasks')
    expect(screen.queryByRole('combobox', { name: 'Đổi trạng thái' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Lưu trữ' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Chuyển thành việc' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sửa' })).toBeInTheDocument()
  })

  test('the time of the last change is shown in Vietnam time, not the browser zone', async () => {
    api({ 'GET /api/workspace/notes': () => listOk([note({ updatedAt: '2026-12-03T17:30:00Z' })]) })
    render(<QuickNotesPanel role="manager" />)
    expect(await screen.findByText('Cập nhật 00:30 04/12/2026')).toBeInTheDocument()
  })
})

describe('QuickNotesPanel: capture', () => {
  test('sends the trimmed text and the labels, clears the box, shows the new note first and keeps focus in the box', async () => {
    let listed = 0
    api({
      'GET /api/workspace/notes': () => listOk(listed++ === 0 ? [] : [note({ id: 'new', content: 'Mua phân bón' })]),
      'POST /api/workspace/notes': () => ok({ data: note({ id: 'new', content: 'Mua phân bón' }) }),
    })
    render(<QuickNotesPanel role="manager" />)
    await screen.findByText('Chưa có ghi chú nào. Ghi lại việc cần nhớ ở ô phía trên.')
    const box = screen.getByLabelText('Ghi chú mới')
    fireEvent.change(box, { target: { value: '  Mua phân bón  ' } })
    fireEvent.change(screen.getByLabelText(/Nhãn/), { target: { value: 'vật tư' } })
    fireEvent.keyDown(screen.getByLabelText(/Nhãn/), { key: 'Enter' })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu ghi chú' }))
    expect(await screen.findByText('Mua phân bón', { selector: 'p' })).toBeInTheDocument()
    const [, init] = calls('POST', '/api/workspace/notes')[0]
    expect(bodyOf(init)).toEqual({ content: 'Mua phân bón', tags: ['vật tư'] })
    expect(box).toHaveValue('')
    expect(box).toHaveFocus()
    expect(screen.getByRole('status')).toHaveTextContent('Đã lưu ghi chú.')
  })

  test('Ctrl+Enter and Cmd+Enter submit, and a second submit while sending is ignored', async () => {
    let release: (value: unknown) => void = () => undefined
    api({
      'GET /api/workspace/notes': () => listOk([]),
      'POST /api/workspace/notes': () => new Promise((resolve) => (release = resolve)),
    })
    render(<QuickNotesPanel role="manager" />)
    await screen.findByText(/Chưa có ghi chú nào/)
    const box = screen.getByLabelText('Ghi chú mới')
    fireEvent.change(box, { target: { value: 'Gọi khách' } })
    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true })
    fireEvent.keyDown(box, { key: 'Enter', metaKey: true })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu ghi chú' }))
    expect(calls('POST', '/api/workspace/notes')).toHaveLength(1)
    await act(async () => release(ok({ data: note({ id: 'x', content: 'Gọi khách' }) })))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Đã lưu ghi chú.'))
    expect(box).toHaveValue('')
    expect(calls('POST', '/api/workspace/notes')).toHaveLength(1)
  })

  test('a 400 is a plain sentence and the text and labels stay in the box', async () => {
    api({
      'GET /api/workspace/notes': () => listOk([]),
      'POST /api/workspace/notes': () => fail(400, 'VALIDATION_ERROR'),
    })
    render(<QuickNotesPanel role="manager" />)
    await screen.findByText(/Chưa có ghi chú nào/)
    const box = screen.getByLabelText('Ghi chú mới')
    fireEvent.change(box, { target: { value: 'Giữ nguyên chữ này' } })
    fireEvent.change(screen.getByLabelText(/Nhãn/), { target: { value: 'nhãn' } })
    fireEvent.keyDown(screen.getByLabelText(/Nhãn/), { key: 'Enter' })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu ghi chú' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Nội dung chưa hợp lệ. Vui lòng kiểm tra độ dài ghi chú và nhãn.')
    expect(box).toHaveValue('Giữ nguyên chữ này')
    expect(screen.getByText('nhãn')).toBeInTheDocument()
  })

  test('the button stays off for an empty or over-long note, and the counter shows the limit', async () => {
    api({ 'GET /api/workspace/notes': () => listOk([]) })
    render(<QuickNotesPanel role="manager" />)
    await screen.findByText(/Chưa có ghi chú nào/)
    const box = screen.getByLabelText('Ghi chú mới')
    expect(screen.getByRole('button', { name: 'Lưu ghi chú' })).toBeDisabled()
    fireEvent.change(box, { target: { value: 'a'.repeat(1001) } })
    expect(screen.getByRole('button', { name: 'Lưu ghi chú' })).toBeDisabled()
    expect(screen.getByText('Ghi chú tối đa 1000 ký tự.')).toBeInTheDocument()
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0)
  })

  test('a sixth label is refused in place and never sent', async () => {
    api({ 'GET /api/workspace/notes': () => listOk([]) })
    render(<QuickNotesPanel role="manager" />)
    await screen.findByText(/Chưa có ghi chú nào/)
    const labelInput = screen.getByLabelText(/Nhãn/)
    for (const tag of ['a', 'b', 'c', 'd', 'e', 'f']) {
      fireEvent.change(labelInput, { target: { value: tag } })
      fireEvent.keyDown(labelInput, { key: 'Enter' })
    }
    expect(screen.getByRole('alert')).toHaveTextContent('Tối đa 5 nhãn.')
    expect(screen.getAllByRole('button', { name: /^Bỏ nhãn/ })).toHaveLength(5)
  })
})

describe('QuickNotesPanel: triage and edit', () => {
  test('a state change sends exactly { state } and reads the list again', async () => {
    api({
      'GET /api/workspace/notes': () => listOk([note()]),
      'PATCH /api/workspace/notes/n1': () => ok({ data: note({ triageState: 'triaged' }) }),
    })
    render(<QuickNotesPanel role="manager" />)
    await screen.findByText('Hỏi giá phân bón')
    fireEvent.change(screen.getByRole('combobox', { name: 'Đổi trạng thái' }), { target: { value: 'triaged' } })
    await waitFor(() => expect(calls('PATCH', '/api/workspace/notes/n1')).toHaveLength(1))
    expect(bodyOf(calls('PATCH', '/api/workspace/notes/n1')[0][1])).toEqual({ state: 'triaged' })
    await waitFor(() => expect(calls('GET', '/api/workspace/notes')).toHaveLength(2))
  })

  test('archive is a DELETE with no body and the word is "Lưu trữ", never "xoá"', async () => {
    api({
      'GET /api/workspace/notes': () => listOk([note()]),
      'DELETE /api/workspace/notes/n1': () => ok({ data: note({ triageState: 'archived' }) }),
    })
    render(<QuickNotesPanel role="manager" />)
    await screen.findByText('Hỏi giá phân bón')
    fireEvent.click(screen.getByRole('button', { name: 'Lưu trữ' }))
    await waitFor(() => expect(calls('DELETE', '/api/workspace/notes/n1')).toHaveLength(1))
    expect(calls('DELETE', '/api/workspace/notes/n1')[0][1]?.body).toBeUndefined()
    expect(screen.queryByText(/xoá/i)).not.toBeInTheDocument()
  })

  test('editing sends exactly { content, tags } with the trimmed text', async () => {
    api({
      'GET /api/workspace/notes': () => listOk([note()]),
      'PATCH /api/workspace/notes/n1': () => ok({ data: note({ content: 'Sửa lại' }) }),
    })
    render(<QuickNotesPanel role="manager" />)
    await screen.findByText('Hỏi giá phân bón')
    fireEvent.click(screen.getByRole('button', { name: 'Sửa' }))
    const area = screen.getByLabelText('Nội dung ghi chú')
    fireEvent.change(area, { target: { value: '  Sửa lại  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(calls('PATCH', '/api/workspace/notes/n1')).toHaveLength(1))
    expect(bodyOf(calls('PATCH', '/api/workspace/notes/n1')[0][1])).toEqual({ content: 'Sửa lại', tags: ['vật tư'] })
  })

  test('the edit counter counts the way the server does: trimmed, so the limit plus trailing whitespace is accepted', async () => {
    api({
      'GET /api/workspace/notes': () => listOk([note()]),
      'PATCH /api/workspace/notes/n1': () => ok({ data: note({ content: 'x' }) }),
    })
    render(<QuickNotesPanel role="manager" />)
    await screen.findByText('Hỏi giá phân bón', { selector: 'p' })
    fireEvent.click(screen.getByRole('button', { name: 'Sửa' }))
    const area = screen.getByLabelText('Nội dung ghi chú')
    fireEvent.change(area, { target: { value: 'a'.repeat(1000) + '\n  ' } })
    const counter = screen.getByText('1000/1000 ký tự')
    expect(area.getAttribute('aria-describedby')).toBe(counter.id)
    expect(screen.getByRole('button', { name: 'Lưu' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(calls('PATCH', '/api/workspace/notes/n1')).toHaveLength(1))
    expect(bodyOf(calls('PATCH', '/api/workspace/notes/n1')[0][1])).toEqual({ content: 'a'.repeat(1000), tags: ['vật tư'] })
  })

  test('the edit counter refuses the limit plus one character', async () => {
    api({ 'GET /api/workspace/notes': () => listOk([note()]) })
    render(<QuickNotesPanel role="manager" />)
    await screen.findByText('Hỏi giá phân bón', { selector: 'p' })
    fireEvent.click(screen.getByRole('button', { name: 'Sửa' }))
    fireEvent.change(screen.getByLabelText('Nội dung ghi chú'), { target: { value: 'a'.repeat(1001) } })
    expect(screen.getByText('Ghi chú tối đa 1000 ký tự.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Lưu' })).toBeDisabled()
  })

  test('a refusal shows its Vietnamese sentence on the card; an unknown code gets the fallback', async () => {
    api({
      'GET /api/workspace/notes': () => listOk([note()]),
      'PATCH /api/workspace/notes/n1': () => fail(422, 'SOMETHING_NEW'),
    })
    render(<QuickNotesPanel role="manager" />)
    await screen.findByText('Hỏi giá phân bón')
    fireEvent.change(screen.getByRole('combobox', { name: 'Đổi trạng thái' }), { target: { value: 'waiting' } })
    expect(await screen.findByRole('alert')).toHaveTextContent('Không thực hiện được. Vui lòng thử lại sau.')
  })

  test('a 404 on a change: the sentence stays on the status line after the re-read removes the card', async () => {
    let reads = 0
    api({
      'GET /api/workspace/notes': () => listOk(reads++ === 0 ? [note()] : []),
      'PATCH /api/workspace/notes/n1': () => fail(404, 'NOT_FOUND'),
    })
    render(<QuickNotesPanel role="manager" />)
    await screen.findByText('Hỏi giá phân bón', { selector: 'p' })
    fireEvent.change(screen.getByRole('combobox', { name: 'Đổi trạng thái' }), { target: { value: 'waiting' } })
    expect(await screen.findByText('Chưa có ghi chú nào. Ghi lại việc cần nhớ ở ô phía trên.')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Không tìm thấy ghi chú. Danh sách đã được tải lại.')
  })
})
