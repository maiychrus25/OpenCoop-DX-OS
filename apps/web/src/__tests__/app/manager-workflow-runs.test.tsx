// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { render, screen, within } from '@testing-library/react'
import ManagerWorkflowRunsPage from '@/app/manager/ai/workflow-runs/page'
import { auth } from '@/auth'
import { requireTenant } from '@/lib/api/tenant'
import type { RunStatus, RunView } from '@/domain/workflow-core/run-view'
import { encodeCursor } from '@/application/workflow-core/WorkflowRunService'

// The store is the only thing below the real service that is replaced: no database on this machine.
const mockStore = { list: jest.fn(), trace: jest.fn(), inventory: jest.fn(), metrics: jest.fn(), triage: jest.fn() }
const mockIsEnabledFor = jest.fn()

jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => {
    throw new Error('NEXT_NOT_FOUND')
  }),
  redirect: jest.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`)
  }),
  useRouter: () => ({ refresh: jest.fn() }),
}))
jest.mock('@/infrastructure/db/workflow-core/PostgresWorkflowRunStore', () => ({ PostgresWorkflowRunStore: jest.fn(() => mockStore) }))
jest.mock('@/infrastructure/db/repositories/prisma-installed-app-repository', () => ({
  PrismaInstalledAppRepository: jest.fn(() => ({ isEnabledFor: mockIsEnabledFor })),
}))

const previousRuns = process.env.DXOS_WORKFLOW_RUNS
const DEAD_ID = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d'
const FAILED_ID = 'b1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d'

function countsWith(overrides: Partial<Record<RunStatus, number>> = {}): Record<RunStatus, number> {
  return { running: 0, done: 0, skipped: 0, limited: 0, failed: 0, dead_letter: 0, dismissed: 0, ...overrides }
}

function runView(overrides: Partial<RunView>): RunView {
  return {
    id: DEAD_ID,
    op: 'care.nudge_staff',
    correlationId: 'outbox:1',
    eventId: 1,
    day: '2000-01-01',
    status: 'done',
    attempts: 1,
    effectsDone: 2,
    reason: null,
    errorCode: null,
    appId: 'workflow-core',
    appVersion: '1.0.0',
    createdAt: '2026-12-04T16:59:30.000Z',
    updatedAt: '2026-12-04T16:59:31.000Z',
    finishedAt: null,
    nextAttemptAt: null,
    ...overrides,
  }
}

async function renderPage(searchParams: Record<string, string | string[]> = {}) {
  render(await ManagerWorkflowRunsPage({ searchParams }))
}

beforeEach(() => {
  jest.clearAllMocks()
  process.env.DXOS_WORKFLOW_RUNS = '1'
  delete process.env.DXOS_WORKFLOW_RETRY
  ;(auth as jest.Mock).mockResolvedValue({ user: { id: 'u-manager', role: 'manager', htxCode: 'HTX-A' } })
  ;(requireTenant as jest.Mock).mockResolvedValue({ userId: 'u-manager', role: 'manager', htxCode: 'HTX-A' })
  mockStore.list.mockResolvedValue({ items: [], next: null })
  mockStore.metrics.mockResolvedValue({ counts: countsWith({ done: 3 }), oldestDueAgeSeconds: null })
  mockStore.inventory.mockResolvedValue([])
  mockStore.trace.mockResolvedValue(null)
  mockIsEnabledFor.mockResolvedValue(true)
})

afterAll(() => {
  if (previousRuns === undefined) delete process.env.DXOS_WORKFLOW_RUNS
  else process.env.DXOS_WORKFLOW_RUNS = previousRuns
})

describe('manager workflow runs page', () => {
  test('switch off answers 404 before the session is read', async () => {
    delete process.env.DXOS_WORKFLOW_RUNS
    await expect(ManagerWorkflowRunsPage({ searchParams: {} })).rejects.toThrow('NEXT_NOT_FOUND')
    expect(auth).not.toHaveBeenCalled()
    expect(mockStore.list).not.toHaveBeenCalled()
  })

  test('an officer is not allowed', async () => {
    ;(auth as jest.Mock).mockResolvedValue({ user: { id: 'u-officer', role: 'officer', htxCode: 'HTX-A' } })
    await expect(ManagerWorkflowRunsPage({ searchParams: {} })).rejects.toThrow('REDIRECT:/unauthorized')
    expect(mockStore.metrics).not.toHaveBeenCalled()
    expect(mockStore.list).not.toHaveBeenCalled()
  })

  test('insufficient evidence shows no zeros', async () => {
    mockStore.metrics.mockResolvedValue({ counts: countsWith(), oldestDueAgeSeconds: null })
    await renderPage()
    expect(screen.getByText('Chưa đủ dữ liệu')).toBeInTheDocument()
    expect(screen.queryAllByText('0')).toHaveLength(0)
    expect(screen.queryAllByRole('definition')).toHaveLength(0)
  })

  test('a dead-lettered run has both actions and a failed run only dismiss', async () => {
    mockStore.list.mockResolvedValue({
      items: [
        runView({ id: DEAD_ID, status: 'dead_letter', correlationId: 'outbox:2', errorCode: 'ETIMEDOUT' }),
        runView({ id: FAILED_ID, status: 'failed', correlationId: 'outbox:3', errorCode: 'ETIMEDOUT' }),
      ],
      next: null,
    })
    mockStore.metrics.mockResolvedValue({ counts: countsWith({ dead_letter: 1, failed: 1 }), oldestDueAgeSeconds: 60 })
    await renderPage()
    const rows = screen.getAllByRole('row')
    const dead = within(rows[1])
    expect(dead.getByRole('button', { name: 'Thử lại một lần' })).toBeInTheDocument()
    expect(dead.getByRole('button', { name: 'Bỏ qua' })).toBeInTheDocument()
    const failed = within(rows[2])
    expect(failed.queryByRole('button', { name: 'Thử lại một lần' })).not.toBeInTheDocument()
    expect(failed.getByRole('button', { name: 'Bỏ qua' })).toBeInTheDocument()
  })

  test('a run without an id has no actions', async () => {
    mockStore.list.mockResolvedValue({ items: [runView({ id: null, status: 'dead_letter', correlationId: 'run:care.nudge_staff:2000-01-01:x' })], next: null })
    mockStore.metrics.mockResolvedValue({ counts: countsWith({ dead_letter: 1 }), oldestDueAgeSeconds: null })
    await renderPage()
    const row = within(screen.getAllByRole('row')[1])
    expect(row.queryAllByRole('button')).toHaveLength(0)
  })

  test('a failed run is labelled Lỗi, and shows its retry time only when retrying is on', async () => {
    const nextAttemptAt = '2026-12-04T03:00:00.000Z'
    mockStore.list.mockResolvedValue({ items: [runView({ id: FAILED_ID, status: 'failed', correlationId: 'outbox:6', nextAttemptAt })], next: null })
    mockStore.metrics.mockResolvedValue({ counts: countsWith({ failed: 1 }), oldestDueAgeSeconds: null })
    const off = render(await ManagerWorkflowRunsPage({ searchParams: {} }))
    const offRow = within(off.getAllByRole('row')[1])
    expect(offRow.getByText('Lỗi')).toBeInTheDocument()
    expect(offRow.queryByText(/Thử lại lúc/)).not.toBeInTheDocument()
    off.unmount()

    process.env.DXOS_WORKFLOW_RETRY = '1'
    const on = render(await ManagerWorkflowRunsPage({ searchParams: {} }))
    expect(within(on.getAllByRole('row')[1]).getByText(/Thử lại lúc/)).toBeInTheDocument()
  })

  test('the trace of an unknown correlation id shows the sentence, not an error', async () => {
    mockStore.trace.mockResolvedValue(null)
    await renderPage({ trace: 'outbox:999' })
    expect(screen.getByText('Không tìm thấy lượt chạy nào của mã này.')).toBeInTheDocument()
  })

  test('the trace shows the trigger and the failed deliveries by code', async () => {
    mockStore.trace.mockResolvedValue({
      trigger: { eventId: 7, topic: 'chat.session.handed_off', occurredAt: '2026-12-04T03:00:00.000Z' },
      deliveries: [{ consumer: 'workflow-core', failed: { attempts: 3, errorClass: 'transient', statusCode: 503, failedAt: '2026-12-04T03:05:00.000Z' } }],
      runs: [],
    })
    await renderPage({ trace: 'outbox:7' })
    expect(screen.getByText('chat.session.handed_off')).toBeInTheDocument()
    expect(screen.getByText(/transient/)).toBeInTheDocument()
    expect(screen.getByText(/503/)).toBeInTheDocument()
  })

  test('the trace link keeps the cursor and the filters, and points at the trace', async () => {
    const after = { createdAt: '2026-12-04 16:59:30.123456+00', op: 'care.nudge_staff', subject: 'event:1', day: '2000-01-01' }
    const cursor = encodeCursor(after)
    mockStore.list.mockResolvedValue({ items: [runView({ status: 'done', correlationId: 'outbox:9' })], next: null })
    await renderPage({ status: 'done', op: 'care.nudge_staff', cursor })
    const url = new URL(screen.getByRole('link', { name: 'Xem dấu vết' }).getAttribute('href') ?? '', 'http://localhost')
    expect(url.pathname).toBe('/manager/ai/workflow-runs')
    expect(url.searchParams.get('status')).toBe('done')
    expect(url.searchParams.get('op')).toBe('care.nudge_staff')
    expect(url.searchParams.get('cursor')).toBe(cursor)
    expect(url.searchParams.get('trace')).toBe('outbox:9')
    expect(url.hash).toBe('#run-trace')
  })

  test.each([
    ['TypeError', true],
    ['Error', true],
    ['P2002', true],
    ['23505', true],
    ['ECONNREFUSED', true],
    ['a b', false],
    ['<b>x</b>', false],
    ['A'.repeat(121), false],
    ['', false],
  ])('the stored error name %j is shown as stored only when it has the shape of a name', async (errorCode, shown) => {
    mockStore.list.mockResolvedValue({ items: [runView({ status: 'failed', id: FAILED_ID, errorCode, correlationId: 'outbox:8' })], next: null })
    mockStore.metrics.mockResolvedValue({ counts: countsWith({ failed: 1 }), oldestDueAgeSeconds: null })
    await renderPage()
    const row = within(screen.getAllByRole('row')[1])
    if (shown) {
      expect(row.getByText(errorCode)).toBeInTheDocument()
    } else {
      expect(row.getByText('—')).toBeInTheDocument()
      if (errorCode !== '') expect(row.queryByText(errorCode)).not.toBeInTheDocument()
    }
  })

  test('a repeated filter parameter counts as its first value', async () => {
    await renderPage({ status: ['failed', 'done'] })
    expect(mockStore.list).toHaveBeenCalledWith('HTX-A', expect.objectContaining({ status: 'failed' }))
  })

  test('no error text reaches the HTML', async () => {
    const leak = 'SECRET-SQL relation core.customers Nguyễn Văn Khách 0912345678'
    mockStore.list.mockResolvedValue({
      items: [
        { ...runView({ id: FAILED_ID, status: 'failed', reason: 'app_not_enabled', errorCode: leak, correlationId: 'outbox:4' }), errorMessage: leak },
        runView({ id: DEAD_ID, status: 'dead_letter', errorCode: 'ETIMEDOUT', correlationId: 'outbox:5', op: 'care.handoff_notify' }),
      ],
      next: null,
    })
    mockStore.trace.mockResolvedValue({ trigger: null, deliveries: [], runs: [], lastError: leak })
    mockStore.metrics.mockResolvedValue({ counts: countsWith({ failed: 1, dead_letter: 1 }), oldestDueAgeSeconds: null })
    await renderPage({ trace: 'outbox:4' })
    expect(screen.getAllByText('ETIMEDOUT').length).toBeGreaterThan(0)
    expect(document.body.innerHTML).not.toContain('SECRET-SQL')
    expect(document.body.innerHTML).not.toContain('0912345678')
    expect(document.body.innerHTML).not.toContain('Nguyễn Văn Khách')
  })

  test('the times show Vietnam time, not UTC', async () => {
    mockStore.list.mockResolvedValue({ items: [runView({ createdAt: '2026-12-04T16:59:30.000Z' })], next: null })
    await renderPage()
    expect(screen.getAllByText(/23:59/).length).toBeGreaterThan(0)
  })

  test('filters and paging come from the address', async () => {
    const after = { createdAt: '2026-12-04 16:59:30.123456+00', op: 'care.nudge_staff', subject: 'event:1', day: '2000-01-01' }
    await renderPage({ status: 'failed', op: 'care.nudge_staff', cursor: encodeCursor(after) })
    expect(mockStore.list).toHaveBeenCalledWith('HTX-A', { status: 'failed', op: 'care.nudge_staff', after })
  })
})
