// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import fs from 'fs'
import path from 'path'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import { SWRConfig } from 'swr'
import { MyTaskAgenda } from '@/components/features/schedule/MyTaskAgenda'
import type { StaffTaskItem } from '@/components/features/staff-tasks/types'

const task = (id: string, due: string, o: Partial<StaffTaskItem> = {}): StaffTaskItem => ({
  id, title_vi: `Việc ${id}`, note_vi: null, due_date: due, status: 'open', assignee_ref: 'user:u1', assignee_name: 'An',
  source_kind: 'care.handoff', source_session_id: null, conversation_href: null, created_at: '2026-12-01T00:00:00Z',
  outcome_vi: null, needs_acceptance: false, submitted_at: null, awaiting_acceptance: false, acceptance_degraded: null, no_acceptor: null, source_ref: null,
  ...o,
})
const respond = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body })

const fetchMock = jest.fn()
const originalFetch = global.fetch

// 17:30 UTC on 4 Dec 2026 is 00:30 on 5 Dec in Vietnam, while the UTC day is still 4 Dec.
const CLOCK = new Date('2026-12-04T17:30:00Z')

function open(role: 'manager' | 'officer' = 'officer', refreshInterval = 0) {
  return render(
    <SWRConfig value={{ provider: () => new Map(), shouldRetryOnError: false, dedupingInterval: 0, refreshInterval }}>
      <MyTaskAgenda role={role} />
    </SWRConfig>,
  )
}

beforeEach(() => {
  jest.useFakeTimers({ now: CLOCK })
  global.fetch = fetchMock.mockReset() as never
})
afterEach(() => {
  // A failed test may leave timers pending; run them and go back to real timers so the next test starts clean.
  act(() => { jest.runOnlyPendingTimers() })
  jest.restoreAllMocks()
  jest.useRealTimers()
})
afterAll(() => {
  global.fetch = originalFetch
})

describe('MyTaskAgenda request', () => {
  test('asks only for the caller\'s unfinished tasks, and nothing else', async () => {
    fetchMock.mockResolvedValue(respond({ tasks: [] }))
    open()
    await screen.findByText('Chưa có việc nào đang mở.')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith('/api/staff-tasks?scope=mine')
  })
})

describe('MyTaskAgenda layout', () => {
  test('groups overdue first, then today, tomorrow and later days, with a fixed clock on a Vietnam day boundary', async () => {
    fetchMock.mockResolvedValue(respond({ tasks: [
      task('later', '2026-12-09'),
      task('vn-today', '2026-12-05'),
      task('utc-yesterday', '2026-12-04'),
      task('tomorrow', '2026-12-06'),
      task('done', '2026-12-01', { status: 'done' }),
    ] }))
    open('officer')
    const headings = await screen.findAllByRole('heading', { level: 3 })
    expect(headings.map((h) => h.textContent)).toEqual(['Quá hạn', 'Hôm nay', 'Ngày mai', expect.stringContaining('09/12/2026')])
    const overdue = screen.getByRole('list', { name: 'Quá hạn' })
    expect(within(overdue).getByText('Việc utc-yesterday')).toBeInTheDocument()
    expect(within(overdue).getByText('Quá hạn', { exact: false })).toBeInTheDocument()
    expect(screen.queryByText('Việc done')).not.toBeInTheDocument()
  })

  test('the browser day does not decide: with the browser on 4 Dec and Vietnam on 5 Dec, 5 Dec is today', async () => {
    jest.spyOn(Date.prototype, 'getFullYear').mockReturnValue(2026)
    jest.spyOn(Date.prototype, 'getMonth').mockReturnValue(11)
    jest.spyOn(Date.prototype, 'getDate').mockReturnValue(4)
    fetchMock.mockResolvedValue(respond({ tasks: [task('vn-today', '2026-12-05'), task('utc-yesterday', '2026-12-04')] }))
    open()
    const today = await screen.findByRole('heading', { level: 3, name: 'Hôm nay' })
    expect(within(today.closest('section') as HTMLElement).getByText('Việc vn-today')).toBeInTheDocument()
    expect(within(screen.getByRole('list', { name: 'Quá hạn' })).getByText('Việc utc-yesterday')).toBeInTheDocument()
  })

  test('the day changes at Vietnam midnight while the page stays open', async () => {
    jest.setSystemTime(new Date('2026-12-04T16:30:00Z')) // 23:30 on 4 Dec in Vietnam
    fetchMock.mockResolvedValue(respond({ tasks: [task('a', '2026-12-05')] }))
    open()
    expect(await screen.findByRole('heading', { level: 3, name: 'Ngày mai' })).toBeInTheDocument()
    act(() => { jest.advanceTimersByTime(40 * 60 * 1000) }) // 00:10 on 5 Dec in Vietnam
    expect(screen.getByRole('heading', { level: 3, name: 'Hôm nay' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 3, name: 'Ngày mai' })).not.toBeInTheDocument()
  })

  test('shows the status in the tasks screen words, the waiting-for-acceptance text and an Mở việc link per task', async () => {
    fetchMock.mockResolvedValue(respond({ tasks: [
      task('a', '2026-12-05', { status: 'in_progress', awaiting_acceptance: true }),
      task('b', '2026-12-05'),
    ] }))
    open('manager')
    await screen.findByText('Việc a')
    expect(screen.getByText('Đang làm')).toBeInTheDocument()
    expect(screen.getByText('Đã nộp, đang chờ nghiệm thu')).toBeInTheDocument()
    expect(screen.getByText('Chưa làm')).toBeInTheDocument()
    const links = screen.getAllByRole('link', { name: /^Mở việc/ })
    expect(links).toHaveLength(2)
    links.forEach((link) => expect(link).toHaveAttribute('href', '/manager/tasks'))
  })

  test('each Mở việc link carries its task title in its accessible name', async () => {
    fetchMock.mockResolvedValue(respond({ tasks: [task('a', '2026-12-05'), task('b', '2026-12-06')] }))
    open('manager')
    expect(await screen.findByRole('link', { name: 'Mở việc: Việc a' })).toHaveTextContent('Mở việc')
    expect(screen.getByRole('link', { name: 'Mở việc: Việc b' })).toHaveTextContent('Mở việc')
  })

  test.each([
    ['must', 'Phải làm'],
    ['should', 'Nên làm'],
    ['could', 'Có thể làm'],
    ['wont', 'Chưa làm đợt này'],
  ] as const)('a %s task shows its priority words "%s"', async (priority, label) => {
    fetchMock.mockResolvedValue(respond({ tasks: [task('a', '2026-12-05', { priority })] }))
    open()
    expect(await screen.findByText(`Ưu tiên: ${label}`)).toBeInTheDocument()
  })

  test('a task not started with priority wont shows the status and the priority as two separate texts', async () => {
    fetchMock.mockResolvedValue(respond({ tasks: [task('a', '2026-12-05', { status: 'open', priority: 'wont' })] }))
    open()
    const status = await screen.findByText('Chưa làm')
    const priority = screen.getByText('Ưu tiên: Chưa làm đợt này')
    expect(priority).not.toBe(status)
    expect(status).toHaveTextContent(/^Chưa làm$/)
  })

  test('a task without a priority shows no priority words', async () => {
    fetchMock.mockResolvedValue(respond({ tasks: [task('a', '2026-12-05'), task('b', '2026-12-05', { priority: null })] }))
    open()
    await screen.findByText('Việc b')
    expect(screen.queryByText(/Ưu tiên:/)).not.toBeInTheDocument()
    for (const label of ['Phải làm', 'Nên làm', 'Có thể làm', 'Chưa làm đợt này']) {
      expect(screen.queryByText(label)).not.toBeInTheDocument()
    }
  })

  test('an officer\'s links go to the officer tasks page', async () => {
    fetchMock.mockResolvedValue(respond({ tasks: [task('a', '2026-12-05')] }))
    open('officer')
    expect(await screen.findByRole('link', { name: 'Mở việc: Việc a' })).toHaveAttribute('href', '/officer/tasks')
  })

  test('shows the list may be incomplete when exactly 200 tasks came back', async () => {
    const tasks = Array.from({ length: 200 }, (_, i) => task(`n${i}`, '2026-12-05'))
    fetchMock.mockResolvedValue(respond({ tasks }))
    open()
    expect(await screen.findByText(/Danh sách có thể chưa đủ/)).toBeInTheDocument()
  })

  test('199 tasks show no incomplete line', async () => {
    const tasks = Array.from({ length: 199 }, (_, i) => task(`n${i}`, '2026-12-05'))
    fetchMock.mockResolvedValue(respond({ tasks }))
    open()
    await screen.findByText('Việc n0')
    expect(screen.queryByText(/Danh sách có thể chưa đủ/)).not.toBeInTheDocument()
  })
})

describe('MyTaskAgenda states', () => {
  test('loading is a calm status line, not an alert', () => {
    fetchMock.mockReturnValue(new Promise(() => undefined))
    open()
    expect(screen.getByRole('status')).toHaveTextContent('Đang tải việc...')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  test('error shows an alert and a retry that loads again', async () => {
    fetchMock.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(respond({ tasks: [task('a', '2026-12-05')] }))
    open()
    expect(await screen.findByRole('alert')).toHaveTextContent('Không thể tải dữ liệu')
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    expect(await screen.findByText('Việc a')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  test('a failed refresh shows only the error, as the tasks screen does, and the retry loads again', async () => {
    fetchMock
      .mockResolvedValueOnce(respond({ tasks: [task('a', '2026-12-05')] }))
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(respond({ tasks: [task('b', '2026-12-05')] }))
    open('officer', 60_000)
    expect(await screen.findByText('Việc a')).toBeInTheDocument()
    await act(async () => { jest.advanceTimersByTime(60_000) })
    expect(await screen.findByRole('alert')).toHaveTextContent('Không thể tải dữ liệu')
    expect(screen.queryByText('Việc a')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    expect(await screen.findByText('Việc b')).toBeInTheDocument()
  })

  test('empty shows the line and a link to the tasks page', async () => {
    fetchMock.mockResolvedValue(respond({ tasks: [] }))
    open('manager')
    expect(await screen.findByText('Chưa có việc nào đang mở.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Mở việc' })).toHaveAttribute('href', '/manager/tasks')
  })
})

describe('MyTaskAgenda storage', () => {
  test('the feature files never touch browser storage', () => {
    const dir = path.join(__dirname, '../../../components/features/schedule')
    const files = ['MyTaskAgenda.tsx', 'agenda-model.ts', 'MyTaskAgenda.module.css']
    for (const file of files) {
      const source = fs.readFileSync(path.join(dir, file), 'utf8')
      expect(source).not.toMatch(/localStorage|sessionStorage|indexedDB|document\.cookie/)
    }
  })
})
