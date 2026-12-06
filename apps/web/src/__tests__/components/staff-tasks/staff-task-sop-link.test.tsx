// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { render, screen, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import { StaffTaskPanel } from '@/components/features/staff-tasks/StaffTaskPanel'

const fetchJsonMock = jest.fn()
jest.mock('@/lib/api/fetch-json', () => ({
  fetchJson: (...args: unknown[]) => fetchJsonMock(...args),
  LOAD_FAILED_MESSAGE: 'Không thể tải dữ liệu. Vui lòng thử lại sau.',
}))

const task = (id: string, sourceKind: string, title: string) => ({
  id, title_vi: title, note_vi: null, due_date: '2026-12-03', status: 'open', assignee_ref: 'user:u1',
  assignee_name: 'An', source_kind: sourceKind, source_session_id: null, conversation_href: null, created_at: '2026-12-02T00:00:00Z',
  source_ref: null,
})

const LINK = 'Xem quy trình mẫu'

beforeEach(() => {
  jest.clearAllMocks()
  fetchJsonMock.mockResolvedValue({
    tasks: [
      task('t3', 'pilot.S3', 'Nương đủ điều kiện cân'),
      task('t4', 'pilot.S4', 'Cân, lập phiếu'),
      task('t9', 'pilot.S9', 'Ghi chi trả'),
      task('t1', 'pilot.S1', 'Tạo phẩm cấp'),
      task('t2', 'pilot.S2', 'Công bố giá hằng ngày'),
      task('tc', 'care.handoff', 'Gọi lại khách hỏi giá'),
    ],
  })
})

// The row of a task is the list item that holds its title.
const rowOf = (title: string) => screen.getByText(title).closest('li') as HTMLElement

describe('StaffTaskPanel sample SOP link (switch on)', () => {
  test('a mapped pilot step links to its sample SOP page of the viewer role', async () => {
    render(<StaffTaskPanel role="accountant" viewerId="u1" sopLinkEnabled />)
    await screen.findByText('Cân, lập phiếu')
    const link = within(rowOf('Cân, lập phiếu')).getByRole('link', { name: LINK })
    expect(link).toHaveAttribute('href', '/accountant/tasks/sop/SOP-WEIGHING-RECEIPT')
    expect(within(rowOf('Ghi chi trả')).getByRole('link', { name: LINK })).toHaveAttribute('href', '/accountant/tasks/sop/SOP-BANK-MONEY-STEPUP')
  })

  test('S1, S2 and a task that is not a pilot step have no sample SOP link', async () => {
    render(<StaffTaskPanel role="manager" viewerId="u1" sopLinkEnabled />)
    await screen.findByText('Cân, lập phiếu')
    expect(within(rowOf('Tạo phẩm cấp')).queryByRole('link', { name: LINK })).not.toBeInTheDocument()
    expect(within(rowOf('Công bố giá hằng ngày')).queryByRole('link', { name: LINK })).not.toBeInTheDocument()
    expect(within(rowOf('Gọi lại khách hỏi giá')).queryByRole('link', { name: LINK })).not.toBeInTheDocument()
  })
})

describe('StaffTaskPanel sample SOP link (switch off)', () => {
  test('My Work shows no sample SOP link at all when the flag is not passed', async () => {
    render(<StaffTaskPanel role="officer" viewerId="u1" />)
    await screen.findByText('Cân, lập phiếu')
    expect(screen.queryByRole('link', { name: LINK })).not.toBeInTheDocument()
  })
})
