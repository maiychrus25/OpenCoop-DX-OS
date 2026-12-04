// SPDX-FileCopyrightText: 2026 OpenTea Developers
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { DocumentsScreen } from '@/components/features/document-lifecycle/DocumentsScreen'
import { apiError, catalogRow, fakeFetch, json, ragStatus } from '@/__tests__/fixtures/document-lifecycle-ui.fixture'

jest.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { id: 'u-me' } } }) }))

const flatFiles = json(200, {
  data: {
    documents: [
      { key: 'para/TC/Projects/report.pdf', name: 'report.pdf', size: 1024, uploadDate: '2026-12-01T00:00:00.000Z' },
      { key: 'para/TC/Projects/report.pdf.txt', name: 'report.pdf.txt', size: 10, uploadDate: '2026-12-01T00:00:00.000Z' },
    ],
    count: 2,
  },
})

function setup(routes: Record<string, any>, role: 'manager' | 'officer' = 'manager') {
  const net = fakeFetch({ 'GET /api/documents': flatFiles, ...routes })
  global.fetch = net.fn as unknown as typeof fetch
  render(<DocumentsScreen htxCode="TC" role={role} canLabel={false} variant={role === 'officer' ? 'officer' : undefined} />)
  return net
}

test('with the switch off the screen is the flat-file list: no managed section, no adopt action, no extra calls', async () => {
  const net = setup({ 'GET /api/documents/catalog': apiError(404, 'NOT_FOUND', 'Tính năng này chưa mở.') })
  expect(await screen.findByText('report.pdf')).toBeInTheDocument()
  await waitFor(() => expect(net.callsTo('GET /api/documents/catalog')).toHaveLength(1))
  expect(screen.queryByRole('heading', { name: 'Tài liệu quản lý' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Nhận nuôi report.pdf' })).toBeNull()
  expect(screen.queryByRole('heading', { name: 'Phạm vi đọc của trợ lý' })).toBeNull()
  expect(net.calls.map((c) => `${c.method} ${c.url.split('?')[0]}`).sort()).toEqual(['GET /api/documents', 'GET /api/documents/catalog'])
})

test('with the switch on the managed section and the adopt action appear, for a manager with the assistant panel', async () => {
  setup({
    'GET /api/documents/catalog': json(200, { data: [catalogRow()] }),
    'GET /api/documents/d1/history': json(200, { data: { document_id: 'd1', current_version_id: 'v1', versions: [] } }),
    'GET /api/documents/rag-phase': json(200, { data: ragStatus({ phase: 'A' }) }),
  })
  expect(await screen.findByRole('heading', { name: 'Tài liệu quản lý' })).toBeInTheDocument()
  expect(screen.getByText('Quy trình sấy')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Nhận nuôi report.pdf' })).toBeInTheDocument()
  // The ".pdf.txt" companion of a file is never adopted on its own.
  expect(screen.queryByRole('button', { name: 'Nhận nuôi report.pdf.txt' })).toBeNull()
  expect(await screen.findByRole('heading', { name: 'Phạm vi đọc của trợ lý' })).toBeInTheDocument()
})

test('an officer gets the managed section but never the assistant panel', async () => {
  const net = setup({
    'GET /api/documents/catalog': json(200, { data: [] }),
  }, 'officer')
  expect(await screen.findByRole('heading', { name: 'Tài liệu quản lý' })).toBeInTheDocument()
  expect(screen.getByText(/Chưa có tài liệu quản lý/)).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'Phạm vi đọc của trợ lý' })).toBeNull()
  expect(net.callsTo('GET /api/documents/rag-phase')).toHaveLength(0)
})

test('adopting a flat file sends its key and says the copy is a draft version 1', async () => {
  const net = setup({
    'GET /api/documents/catalog': json(200, { data: [] }),
    'POST /api/documents/adopt': json(201, { data: { document_id: 'd5', version_no: 1, classification: 'CONFIDENTIAL', review_state: 'DRAFT' } }),
  }, 'officer')
  fireEvent.click(await screen.findByRole('button', { name: 'Nhận nuôi report.pdf' }))
  expect(await screen.findByRole('status')).toHaveTextContent('Đã nhận nuôi "report.pdf" thành tài liệu quản lý. Bản 1 là bản nháp, chờ duyệt.')
  expect(net.callsTo('POST /api/documents/adopt')[0].body).toEqual({ key: 'para/TC/Projects/report.pdf' })
})

test('a file adopted before is refused with its own text', async () => {
  setup({
    'GET /api/documents/catalog': json(200, { data: [] }),
    'GET /api/documents/rag-phase': json(200, { data: ragStatus() }),
    'POST /api/documents/adopt': apiError(409, 'ALREADY_ADOPTED', 'x'),
  })
  fireEvent.click(await screen.findByRole('button', { name: 'Nhận nuôi report.pdf' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Tệp này đã được nhận nuôi thành tài liệu quản lý.')
})

test('the managed section and the assistant panel are inside the screen, not replacing the flat list', async () => {
  setup({
    'GET /api/documents/catalog': json(200, { data: [] }),
    'GET /api/documents/rag-phase': json(200, { data: ragStatus() }),
  })
  const section = await screen.findByRole('region', { name: 'Tài liệu quản lý' })
  expect(within(section).getByText(/Chưa có tài liệu quản lý/)).toBeInTheDocument()
  expect(screen.getByText('report.pdf')).toBeInTheDocument()
})
