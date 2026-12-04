// SPDX-FileCopyrightText: 2026 OpenTea Developers
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { RagPhasePanel } from '@/components/features/document-lifecycle/RagPhasePanel'
import { apiError, catalogRow, fakeFetch, json, ME, OTHER, ragDifference, ragStatus } from '@/__tests__/fixtures/document-lifecycle-ui.fixture'

/** A status that changes after a request or an approval, the way the server does. */
function statefulStatus(initial: Record<string, unknown>, after: Record<string, unknown> | null = null) {
  let current = initial
  return {
    read: () => json(200, { data: current }),
    advance: () => { if (after) current = after },
  }
}

function setup(routes: Record<string, any>, documents = [catalogRow()]) {
  const notify = jest.fn()
  const net = fakeFetch(routes)
  global.fetch = net.fn as unknown as typeof fetch
  render(<RagPhasePanel userId={ME} documents={documents as never} notify={notify} />)
  return { notify, net }
}

test('the phase is shown in words; B and C say they are experimental', async () => {
  setup({ 'GET /api/documents/rag-phase': json(200, { data: ragStatus({ phase: 'A' }) }) })
  expect(await screen.findByText(/Giai đoạn A: trợ lý chỉ đọc tệp phẳng như trước/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Yêu cầu chuyển sang giai đoạn B' })).toBeEnabled()
  expect(screen.queryByRole('button', { name: 'Duyệt yêu cầu' })).toBeNull()
})

test('from B the steps are A or C, one at a time; there is no jump to A from C', async () => {
  setup({ 'GET /api/documents/rag-phase': json(200, { data: ragStatus({ phase: 'B' }) }) })
  expect(await screen.findByRole('button', { name: 'Yêu cầu chuyển sang giai đoạn A' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Yêu cầu chuyển sang giai đoạn C' })).toBeInTheDocument()
  expect(screen.getByText(/thử nghiệm/, { selector: 'p' })).toBeInTheDocument()
})

test('a request is sent with its step, then the pending difference is shown for a second manager', async () => {
  const status = statefulStatus(ragStatus({ phase: 'A' }), ragStatus({
    phase: 'A',
    pending: { id: 'r1', to_phase: 'B', requested_by_id: OTHER, requested_at: '2026-12-04T01:00:00.000Z', difference: ragDifference() },
  }))
  const { notify, net } = setup({
    'GET /api/documents/rag-phase': () => status.read(),
    'POST /api/documents/rag-phase': () => { status.advance(); return json(201, { data: { id: 'r1', from_phase: 'A', to_phase: 'B', difference: ragDifference() } }) },
    'POST /api/documents/rag-phase/requests/r1/approve': json(200, { data: { id: 'r1' } }),
  }, [catalogRow({ id: 'd1', title: 'Quy trình sấy' })])
  fireEvent.click(await screen.findByRole('button', { name: 'Yêu cầu chuyển sang giai đoạn B' }))
  await waitFor(() => expect(notify).toHaveBeenCalledWith('ok', 'Đã gửi yêu cầu chuyển sang giai đoạn B. Cần một quản lý khác duyệt.'))
  expect(net.callsTo('POST /api/documents/rag-phase')[0].body).toEqual({ to_phase: 'B' })

  const pending = await screen.findByTestId('rag-pending')
  expect(within(pending).getByText(/Vào phạm vi đọc: 1 tài liệu/)).toBeInTheDocument()
  expect(within(pending).getByText(/Tệp phẳng đã gắn nhãn vào: 3/)).toBeInTheDocument()
  expect(within(pending).getByText('Quy trình sấy · Nội bộ')).toBeInTheDocument()

  fireEvent.click(within(pending).getByRole('button', { name: 'Duyệt yêu cầu' }))
  await waitFor(() => expect(notify).toHaveBeenCalledWith('ok', 'Đã duyệt. Phạm vi đọc của trợ lý đã đổi.'))
  expect(net.callsTo('POST /api/documents/rag-phase/requests/r1/approve')).toHaveLength(1)
})

test('the person who asked never gets the approve action', async () => {
  setup({
    'GET /api/documents/rag-phase': json(200, { data: ragStatus({ phase: 'A', pending: { id: 'r1', to_phase: 'B', requested_by_id: ME, requested_at: '2026-12-04T01:00:00.000Z', difference: ragDifference() } }) }),
  })
  const pending = await screen.findByTestId('rag-pending')
  expect(within(pending).queryByRole('button', { name: 'Duyệt yêu cầu' })).toBeNull()
  expect(within(pending).getByText(/Anh\/chị là người yêu cầu/)).toBeInTheDocument()
})

test('a difference names a document that is no longer in the list instead of hiding it', async () => {
  setup({
    'GET /api/documents/rag-phase': json(200, { data: ragStatus({ phase: 'A', pending: { id: 'r1', to_phase: 'B', requested_by_id: OTHER, requested_at: '2026-12-04T01:00:00.000Z', difference: ragDifference({ entering: [{ id: 'gone', level: 'PUBLIC' }] }) } }) }),
  }, [])
  const pending = await screen.findByTestId('rag-pending')
  expect(within(pending).getByText(/Tài liệu không còn trong danh mục · Công khai/)).toBeInTheDocument()
})

test.each([
  ['SELF_APPROVAL_FORBIDDEN', 'Cần một quản lý khác'],
  ['UNLABELLED_WOULD_ENTER', 'không còn là Công khai hoặc Nội bộ'],
  ['REQUEST_NOT_PENDING', 'không còn chờ duyệt'],
  ['PHASE_STEP_NOT_ALLOWED', 'từng bước'],
])('a refusal %s is shown in words', async (code, fragment) => {
  const { notify } = setup({
    'GET /api/documents/rag-phase': json(200, { data: ragStatus({ phase: 'A', pending: { id: 'r1', to_phase: 'B', requested_by_id: OTHER, requested_at: '2026-12-04T01:00:00.000Z', difference: ragDifference() } }) }),
    'POST /api/documents/rag-phase/requests/r1/approve': apiError(409, code, 'x'),
    'POST /api/documents/rag-phase': apiError(409, code, 'x'),
  })
  const pending = await screen.findByTestId('rag-pending')
  fireEvent.click(within(pending).getByRole('button', { name: 'Duyệt yêu cầu' }))
  await waitFor(() => expect(notify).toHaveBeenCalledWith('error', expect.stringContaining(fragment)))
})

test('a load failure is shown, not a silent empty panel', async () => {
  setup({ 'GET /api/documents/rag-phase': apiError(500, 'INTERNAL_ERROR', 'x') })
  expect(await screen.findByRole('alert')).toHaveTextContent('Không thực hiện được thao tác')
})
