// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import DataQualityIssuesPage from '@/app/manager/data-quality/issues/page'
import { IssueQueue } from '@/components/features/data-quality/IssueQueue'

const mockRequireTenant = jest.fn()
jest.mock('@/lib/api/tenant', () => ({ requireTenant: (...args: unknown[]) => mockRequireTenant(...args) }))

// The repository is the only data source; the use cases above it are the real ones.
const mockRepo = { list: jest.fn() }
jest.mock('@/infrastructure/db/data-quality/PrismaDataQualityIssueRepository', () => ({
  PrismaDataQualityIssueRepository: class {
    list(...args: unknown[]) {
      return mockRepo.list(...args)
    }
  },
}))

// The queue's actions need a router, which only the app mounts; the redirect and not-found helpers stay real.
jest.mock('next/navigation', () => ({
  ...jest.requireActual('next/navigation'),
  useRouter: () => ({ refresh: jest.fn() }),
}))

const ACK_USER = 'usr-ack-9f3c'
const RES_USER = 'usr-res-7d2e'

const issue = (overrides: Record<string, unknown> = {}) => ({
  id: 'dq-open-1',
  htx_profile_id: 'htx-1',
  rule_id: 'DQ-VAL-06',
  severity: 'P0_BLOCKER',
  source_table: 'core.metric_observations',
  source_record_id: 'rec-open-1',
  data_status: 'insufficient_evidence',
  status: 'OPEN',
  owner_role: 'manager',
  exclude_from_kpi: true,
  detected_at: new Date('2026-12-03T02:00:00Z'),
  acknowledged_at: null,
  acknowledged_by_id: null,
  resolved_at: null,
  resolved_by_id: null,
  resolution_note: null,
  resolution_ref: null,
  detail: { error: 'SOURCE_ERROR', stored_hash: 'ab'.repeat(32) },
  ...overrides,
})

const manager = { userId: 'user-manager-1', role: 'manager', htxCode: 'TC', htxProfileId: 'htx-1' }

// Rows keyed by status, the way the repository answers one status per call.
function seed(byStatus: Record<string, unknown[]>) {
  mockRepo.list.mockImplementation(async (_htx: string, _roles: string[], status: string) => ({ items: byStatus[status] ?? [], next_cursor: null }))
}

async function renderPage(searchParams: Record<string, string | string[] | undefined> = {}) {
  const { container } = render(await DataQualityIssuesPage({ searchParams }))
  return container
}

const originalFlag = process.env.DXOS_METRIC_SHADOW

beforeEach(() => {
  jest.clearAllMocks()
  process.env.DXOS_METRIC_SHADOW = '1'
  mockRequireTenant.mockResolvedValue(manager)
  seed({})
})

afterAll(() => {
  if (originalFlag === undefined) delete process.env.DXOS_METRIC_SHADOW
  else process.env.DXOS_METRIC_SHADOW = originalFlag
})

// The queue element the page returns: its props are what the browser receives as the page payload.
function findQueue(node: unknown): React.ReactElement | null {
  if (!node || typeof node !== 'object') return null
  const element = node as React.ReactElement<{ children?: unknown }>
  if (element.type === IssueQueue) return element
  const children = element.props?.children
  for (const child of Array.isArray(children) ? children : [children]) {
    const found = findQueue(child)
    if (found) return found
  }
  return null
}

describe('manager data quality issue page', () => {
  test('switch off answers 404 before the tenant is read', async () => {
    process.env.DXOS_METRIC_SHADOW = ''
    await expect(DataQualityIssuesPage({ searchParams: {} })).rejects.toThrow('NEXT_NOT_FOUND')
    expect(mockRequireTenant).not.toHaveBeenCalled()
    expect(mockRepo.list).not.toHaveBeenCalled()
  })

  test('an officer is not allowed', async () => {
    mockRequireTenant.mockResolvedValue({ ...manager, role: 'officer' })
    await expect(DataQualityIssuesPage({ searchParams: {} })).rejects.toMatchObject({ digest: expect.stringContaining('/unauthorized') })
    expect(mockRepo.list).not.toHaveBeenCalled()
  })

  test('without a status the page shows the open and the acknowledged items in two groups', async () => {
    seed({
      OPEN: [issue({ id: 'dq-open-1', rule_id: 'DQ-VAL-06' })],
      ACKNOWLEDGED: [issue({ id: 'dq-ack-1', rule_id: 'DQ-FRESH-06', status: 'ACKNOWLEDGED', severity: 'P1_WARN', exclude_from_kpi: false, acknowledged_at: new Date('2026-12-03T03:00:00Z') })],
    })
    await renderPage({})
    expect(mockRepo.list).toHaveBeenCalledWith('htx-1', ['manager', 'accountant', 'officer'], 'OPEN', 50, null)
    expect(mockRepo.list).toHaveBeenCalledWith('htx-1', ['manager', 'accountant', 'officer'], 'ACKNOWLEDGED', 50, null)
    expect(screen.getByRole('heading', { name: 'Mục mới, chưa ai nhận' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Đã nhận, chưa đóng' })).toBeInTheDocument()
    expect(screen.getByText('DQ-VAL-06')).toBeInTheDocument()
    expect(screen.getByText('DQ-FRESH-06')).toBeInTheDocument()
  })

  test('a closed list shows the note and no action', async () => {
    seed({
      RESOLVED: [issue({ id: 'dq-res-1', status: 'RESOLVED', resolved_at: new Date('2026-12-03T04:00:00Z'), resolution_note: 'Đã đối chiếu lại nguồn, số đúng', resolution_ref: 'PHIEU-12', resolved_by_id: RES_USER })],
    })
    await renderPage({ status: 'RESOLVED' })
    expect(screen.getByText('Đã đối chiếu lại nguồn, số đúng')).toBeInTheDocument()
    expect(screen.getByText('PHIEU-12')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Đã nhận' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Đã xử lý' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Bỏ qua' })).not.toBeInTheDocument()
  })

  test('an unknown status shows the sentence, not an error', async () => {
    const container = await renderPage({ status: 'NOPE' })
    expect(screen.getByText('Trạng thái này không có trong danh sách. Hãy chọn một mục ở trên.')).toBeInTheDocument()
    expect(mockRepo.list).not.toHaveBeenCalled()
    expect(container).not.toHaveTextContent('Application error')
  })

  test('a bad cursor shows the sentence, not an error', async () => {
    await renderPage({ status: 'OPEN', cursor: '' })
    expect(screen.getByText('Liên kết trang này không hợp lệ. Hãy mở lại danh sách từ đầu.')).toBeInTheDocument()
    expect(mockRepo.list).not.toHaveBeenCalled()
  })

  test('a status given twice uses the first value', async () => {
    await renderPage({ status: ['DISMISSED', 'OPEN'] })
    expect(mockRepo.list).toHaveBeenCalledTimes(1)
    expect(mockRepo.list).toHaveBeenCalledWith('htx-1', ['manager', 'accountant', 'officer'], 'DISMISSED', 50, null)
  })

  test('no user id reaches the HTML', async () => {
    seed({
      OPEN: [issue({ acknowledged_by_id: ACK_USER, resolved_by_id: RES_USER })],
      RESOLVED: [issue({ id: 'dq-res-2', status: 'RESOLVED', resolution_note: 'Đã đối chiếu lại nguồn, số đúng', acknowledged_by_id: ACK_USER, resolved_by_id: RES_USER })],
    })
    const open = await renderPage({})
    expect(open.innerHTML).not.toContain(ACK_USER)
    expect(open.innerHTML).not.toContain(RES_USER)
    const closed = await renderPage({ status: 'RESOLVED' })
    expect(closed.innerHTML).not.toContain(ACK_USER)
    expect(closed.innerHTML).not.toContain(RES_USER)
  })

  // Turns red if a row carries a user id as a prop: the page payload would then reach the browser even though the HTML does not show it.
  test('no user id reaches the props of the queue', async () => {
    seed({
      OPEN: [issue({ acknowledged_by_id: ACK_USER, resolved_by_id: RES_USER })],
      RESOLVED: [issue({ id: 'dq-res-2', status: 'RESOLVED', resolution_note: 'Đã đối chiếu lại nguồn, số đúng', acknowledged_by_id: ACK_USER, resolved_by_id: RES_USER })],
    })
    for (const searchParams of [{}, { status: 'RESOLVED' }]) {
      const queue = findQueue(await DataQualityIssuesPage({ searchParams }))
      expect(queue).not.toBeNull()
      const sections = (queue as React.ReactElement<{ sections: { items: Record<string, unknown>[] }[] }>).props.sections
      const keys = sections.flatMap((section) => section.items.flatMap((item) => Object.keys(item)))
      expect(keys.filter((key) => key.endsWith('_by_id'))).toEqual([])
      const payload = JSON.stringify(sections)
      expect(payload).not.toContain(ACK_USER)
      expect(payload).not.toContain(RES_USER)
    }
  })

  // Turns red if a single status falls back to "no work" when its list is empty.
  test('a single status with nothing in it says the neutral sentence, never "no work"', async () => {
    await renderPage({ status: 'ACKNOWLEDGED' })
    expect(screen.getByText('Chưa có mục nào trong danh sách này.')).toBeInTheDocument()
    expect(screen.queryByText('Chưa có việc cần xử lý')).not.toBeInTheDocument()
    await renderPage({ status: 'OPEN', cursor: 'abc-no-match' })
    expect(screen.getAllByText('Chưa có mục nào trong danh sách này.')).toHaveLength(2)
    expect(screen.queryByText('Chưa có việc cần xử lý')).not.toBeInTheDocument()
  })

  test('nothing to do shows "Chưa có việc cần xử lý"', async () => {
    await renderPage({})
    expect(screen.getByText('Chưa có việc cần xử lý')).toBeInTheDocument()
  })
})
