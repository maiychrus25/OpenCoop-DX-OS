// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { toast } from 'sonner'
import { DocumentsScreen } from '@/components/features/document-lifecycle/DocumentsScreen'
import { apiError, catalogRow, fakeFetch, json, ragStatus, reply } from '@/__tests__/fixtures/document-lifecycle-ui.fixture'

jest.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { id: 'u-me' } } }) }))
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))

const flatFiles = json(200, {
  data: {
    documents: [
      { key: 'para/TC/Projects/report.pdf', name: 'report.pdf', size: 1024, uploadDate: '2026-12-01T00:00:00.000Z' },
      { key: 'para/TC/Projects/report.pdf.txt', name: 'report.pdf.txt', size: 10, uploadDate: '2026-12-01T00:00:00.000Z' },
    ],
    count: 2,
  },
})

function setup(routes: Record<string, any>, role: 'manager' | 'officer' = 'manager', files: unknown = flatFiles) {
  const net = fakeFetch({ 'GET /api/documents': files as never, ...routes })
  global.fetch = net.fn as unknown as typeof fetch
  render(<DocumentsScreen htxCode="TC" role={role} canLabel={false} variant={role === 'officer' ? 'officer' : undefined} />)
  return net
}

beforeEach(() => {
  jest.clearAllMocks()
})

test('with the switch off (404) the screen is the flat-file list: no managed section, no adopt action, no extra calls', async () => {
  const net = setup({ 'GET /api/documents/catalog': apiError(404, 'NOT_FOUND', 'Tính năng này chưa mở.') })
  expect(await screen.findByText('report.pdf')).toBeInTheDocument()
  await waitFor(() => expect(net.callsTo('GET /api/documents/catalog')).toHaveLength(1))
  expect(screen.queryByRole('heading', { name: 'Tài liệu quản lý' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Nhận nuôi report.pdf' })).toBeNull()
  expect(screen.queryByRole('heading', { name: 'Phạm vi đọc của trợ lý' })).toBeNull()
  expect(screen.queryByText('Thử lại')).toBeNull()
  expect(net.calls.map((c) => `${c.method} ${c.url.split('?')[0]}`).sort()).toEqual(['GET /api/documents', 'GET /api/documents/catalog'])
})

test.each([[500], [401]])('a probe answer %i is a failure with a retry, never read as off', async (status) => {
  let answer: unknown = apiError(status, 'INTERNAL_ERROR', 'x')
  // The spaces route is declared too: a spaces failure would be a second alert (fixture completed, no assertion changed).
  const net = setup({ 'GET /api/documents/catalog': () => (answer as never), 'GET /api/documents/spaces': json(200, { data: [] }) })
  expect(await screen.findByRole('alert')).toHaveTextContent('Chưa kiểm tra được tình trạng tính năng')
  expect(screen.getByText('report.pdf')).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'Tài liệu quản lý' })).toBeNull()
  answer = json(200, { data: [] })
  fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
  expect(await screen.findByRole('heading', { name: 'Tài liệu quản lý' })).toBeInTheDocument()
  expect(net.callsTo('GET /api/documents/catalog')).toHaveLength(2)
  expect(screen.queryByRole('alert')).toBeNull()
})

test('with the switch on the managed section and the adopt action appear, and a manager gets the assistant panel', async () => {
  setup({
    'GET /api/documents/catalog': json(200, { data: [catalogRow()] }),
    'GET /api/documents/spaces': json(200, { data: [] }),
    'GET /api/documents/d1/history': json(200, { data: { document_id: 'd1', current_version_id: 'v1', versions: [] } }),
    'GET /api/documents/rag-phase': json(200, { data: ragStatus({ phase: 'A' }) }),
  })
  expect(await screen.findByRole('heading', { name: 'Tài liệu quản lý' })).toBeInTheDocument()
  // The managed content is tied to the named region, not only to the page (R6).
  expect(within(screen.getByRole('region', { name: 'Tài liệu quản lý' })).getByText('Quy trình sấy')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Nhận nuôi report.pdf' })).toBeInTheDocument()
  // The ".pdf.txt" companion of a file is never adopted on its own.
  expect(screen.queryByRole('button', { name: 'Nhận nuôi report.pdf.txt' })).toBeNull()
  expect(await screen.findByRole('heading', { name: 'Phạm vi đọc của trợ lý' })).toBeInTheDocument()
})

test('an officer gets the managed section but never the assistant panel', async () => {
  const net = setup({ 'GET /api/documents/catalog': json(200, { data: [] }), 'GET /api/documents/spaces': json(200, { data: [] }) }, 'officer')
  expect(await screen.findByRole('heading', { name: 'Tài liệu quản lý' })).toBeInTheDocument()
  expect(screen.getByText(/Chưa có tài liệu quản lý/)).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'Phạm vi đọc của trợ lý' })).toBeNull()
  expect(net.callsTo('GET /api/documents/rag-phase')).toHaveLength(0)
})

test('adopting a flat file sends its key; the outcome is a toast and says the next step', async () => {
  const net = setup({
    'GET /api/documents/catalog': json(200, { data: [] }),
    'GET /api/documents/spaces': json(200, { data: [] }),
    'POST /api/documents/adopt': json(201, { data: { document_id: 'd5', version_no: 1, classification: 'CONFIDENTIAL', review_state: 'DRAFT' } }),
  }, 'officer')
  fireEvent.click(await screen.findByRole('button', { name: 'Nhận nuôi report.pdf' }))
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Đã nhận nuôi "report.pdf" thành tài liệu quản lý. Bản 1 là bản nháp; hãy bấm Gửi duyệt.'))
  expect(net.callsTo('POST /api/documents/adopt')[0].body).toEqual({ key: 'para/TC/Projects/report.pdf' })
  expect(screen.queryByRole('status')).toBeNull()
})

test('a file adopted before is refused with its own text in a toast', async () => {
  setup({
    'GET /api/documents/catalog': json(200, { data: [] }),
    'GET /api/documents/spaces': json(200, { data: [] }),
    'GET /api/documents/rag-phase': json(200, { data: ragStatus() }),
    'POST /api/documents/adopt': apiError(409, 'ALREADY_ADOPTED', 'x'),
  })
  fireEvent.click(await screen.findByRole('button', { name: 'Nhận nuôi report.pdf' }))
  // Changed (m8): an error toast stays until it is dismissed.
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Tệp này đã được nhận nuôi thành tài liệu quản lý.', expect.objectContaining({ duration: Infinity })))
})

test('a file under Archives asks first: it is archived and cannot be published', async () => {
  const archives = json(200, { data: { documents: [{ key: 'para/TC/Archives/old.pdf', name: 'old.pdf', size: 5, uploadDate: '2026-12-01T00:00:00.000Z' }], count: 1 } })
  const net = setup({
    'GET /api/documents/catalog': json(200, { data: [] }),
    'GET /api/documents/spaces': json(200, { data: [] }),
    'POST /api/documents/adopt': reply(201, { data: { document_id: 'd9', version_no: 1, classification: 'CONFIDENTIAL', review_state: 'DRAFT' } }),
  }, 'officer', archives)
  fireEvent.click(await screen.findByRole('button', { name: 'Nhận nuôi old.pdf' }))
  const dialog = await screen.findByRole('dialog')
  expect(within(dialog).getByText(/sẽ được lưu trữ và không thể công bố/)).toBeInTheDocument()
  expect(net.callsTo('POST /api/documents/adopt')).toHaveLength(0)
  fireEvent.click(within(dialog).getByRole('button', { name: 'Nhận nuôi và lưu trữ' }))
  await waitFor(() => expect(net.callsTo('POST /api/documents/adopt')).toHaveLength(1))
  expect(net.callsTo('POST /api/documents/adopt')[0].body).toEqual({ key: 'para/TC/Archives/old.pdf' })
  // Changed (R7): an officer is told that only managers still see the archived document.
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Đã nhận nuôi "old.pdf" thành tài liệu lưu trữ. Tài liệu này không thể công bố; chỉ quản lý còn thấy tài liệu này.'))
})

test('a manager adopting an archived file keeps the short text (R7)', async () => {
  const archives = json(200, { data: { documents: [{ key: 'para/TC/Archives/old.pdf', name: 'old.pdf', size: 5, uploadDate: '2026-12-01T00:00:00.000Z' }], count: 1 } })
  setup({
    'GET /api/documents/catalog': json(200, { data: [] }),
    'GET /api/documents/spaces': json(200, { data: [] }),
    'GET /api/documents/rag-phase': json(200, { data: ragStatus() }),
    'POST /api/documents/adopt': json(201, { data: { document_id: 'd9', version_no: 1, classification: 'CONFIDENTIAL', review_state: 'DRAFT' } }),
  }, 'manager', archives)
  fireEvent.click(await screen.findByRole('button', { name: 'Nhận nuôi old.pdf' }))
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Nhận nuôi và lưu trữ' }))
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Đã nhận nuôi "old.pdf" thành tài liệu lưu trữ. Tài liệu này không thể công bố.'))
})

test('the same error twice replaces the earlier toast: one id per text (R5)', async () => {
  setup({
    'GET /api/documents/catalog': json(200, { data: [] }),
    'GET /api/documents/spaces': json(200, { data: [] }),
    'POST /api/documents/adopt': apiError(409, 'ALREADY_ADOPTED', 'x'),
  }, 'officer')
  fireEvent.click(await screen.findByRole('button', { name: 'Nhận nuôi report.pdf' }))
  await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
  fireEvent.click(screen.getByRole('button', { name: 'Nhận nuôi report.pdf' }))
  await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2))
  const [first, second] = (toast.error as jest.Mock).mock.calls
  expect(first[1]).toEqual(expect.objectContaining({ id: 'Tệp này đã được nhận nuôi thành tài liệu quản lý.' }))
  expect(second[1]).toEqual(first[1])
})

test('a failed spaces call keeps the fresh catalogue, says so with a retry, and does not file documents under "no space" (m9)', async () => {
  let spacesAnswer: unknown = apiError(500, 'INTERNAL_ERROR', 'x')
  setup({
    'GET /api/documents/catalog': json(200, { data: [catalogRow({ space_id: 's1' })] }),
    'GET /api/documents/spaces': () => spacesAnswer as never,
    'GET /api/documents/rag-phase': json(200, { data: ragStatus() }),
  })
  expect(await screen.findByText('Quy trình sấy')).toBeInTheDocument()
  expect(screen.getByRole('alert')).toHaveTextContent('Chưa tải được danh sách không gian')
  expect(screen.queryByRole('heading', { name: 'Không thuộc không gian nào' })).toBeNull()
  spacesAnswer = json(200, { data: [] })
  fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
  expect(await screen.findByRole('heading', { name: 'Không thuộc không gian nào' })).toBeInTheDocument()
  expect(screen.queryByRole('alert')).toBeNull()
})
