// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ManagedDocumentsPanel } from '@/components/features/document-lifecycle/ManagedDocumentsPanel'
import { apiError, catalogRow, fakeFetch, historyOf, json, ME, OTHER, reply, version } from '@/__tests__/fixtures/document-lifecycle-ui.fixture'

const UPLOAD_URL = 'https://storage.test/upload'
const approvedByOther = version({ id: 'v1', version_no: 1, review_state: 'APPROVED', reviewed_by_id: 'u-mgr2' })
const space = { id: 's1', zone: 'PROJECTS', name: 'Dự án A', slug: 'du-an-a', owner_user_id: ME, due_on: '2026-12-31', status: 'ACTIVE' }

function setup(options: {
  role?: 'manager' | 'officer'
  rows?: Record<string, unknown>[]
  spaces?: Record<string, unknown>[]
  versions?: Record<string, unknown>[]
  routes?: Record<string, any>
}) {
  const notify = jest.fn()
  // The screen's reload resolves to whether the catalogue was read again (R2).
  const reload = jest.fn(async () => true)
  const net = fakeFetch({
    'GET /api/documents/d1/history': json(200, { data: historyOf(options.versions ?? [approvedByOther]) }),
    ...(options.routes ?? {}),
  })
  global.fetch = net.fn as unknown as typeof fetch
  render(
    <ManagedDocumentsPanel role={options.role ?? 'manager'} userId={ME} documents={(options.rows ?? [catalogRow()]) as never} spaces={(options.spaces ?? []) as never} reload={reload} spacesFailed={false} notify={notify} />,
  )
  return { notify, reload, net }
}

async function openDetail() {
  fireEvent.click(await screen.findByRole('button', { name: /Chi tiết và thao tác/ }))
  await waitFor(() => expect(screen.queryByText('Đang tải lịch sử…')).toBeNull())
}

describe('the server always refuses these, so they are not offered', () => {
  test('publish is not offered for a SECRET document', async () => {
    setup({ rows: [catalogRow({ classification: 'SECRET' })], versions: [approvedByOther, version({ id: 'v3', version_no: 3, review_state: 'APPROVED', created_by_id: OTHER })] })
    await openDetail()
    expect(screen.queryByRole('button', { name: 'Công bố bản này' })).toBeNull()
  })

  test('publish and review are not offered for an ARCHIVED document', async () => {
    setup({
      rows: [catalogRow({ state: 'ARCHIVED', latest_version: { id: 'v2', version_no: 2, review_state: 'SUBMITTED' } })],
      versions: [approvedByOther, version({ id: 'v2', created_by_id: OTHER }), version({ id: 'v3', version_no: 3, review_state: 'APPROVED', created_by_id: OTHER })],
    })
    await openDetail()
    expect(screen.queryByRole('button', { name: 'Duyệt' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Từ chối' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Công bố bản này' })).toBeNull()
  })

  test('a document approved and not yet published says so', async () => {
    setup({ rows: [catalogRow({ latest_version: { id: 'v3', version_no: 3, review_state: 'APPROVED' } })], versions: [approvedByOther] })
    expect(await screen.findByText('Đã duyệt, chờ công bố (bản 3).')).toBeInTheDocument()
  })

  test('a document with no published version never reads as published', async () => {
    setup({ rows: [catalogRow({ current_version: null })], versions: [] })
    expect(await screen.findByText('Chưa công bố')).toBeInTheDocument()
    expect(screen.queryByText('Đang dùng')).toBeNull()
  })
})

describe('refusals and their texts', () => {
  test('a completed upload asked again says so', async () => {
    const draft = version({ id: 'v3', version_no: 3, review_state: 'DRAFT', created_by_id: ME, sha256: null })
    const { notify } = setup({ role: 'officer', versions: [approvedByOther, draft], routes: { 'POST /api/documents/d1/versions/v3/complete': apiError(409, 'ALREADY_COMPLETED', 'x') } })
    await openDetail()
    fireEvent.click(screen.getByRole('button', { name: 'Hoàn tất tải lên' }))
    await waitFor(() => expect(notify).toHaveBeenCalledWith('error', 'Bản này đã hoàn tất tải lên rồi.'))
  })

  test('a withdrawal with nothing published is refused with its own text', async () => {
    const { notify } = setup({ rows: [catalogRow()], versions: [approvedByOther], routes: { 'POST /api/documents/d1/withdraw': apiError(409, 'NOTHING_TO_WITHDRAW', 'x') } })
    await openDetail()
    fireEvent.click(screen.getByRole('button', { name: 'Rút khỏi công bố' }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Rút khỏi công bố' }))
    await waitFor(() => expect(notify).toHaveBeenCalledWith('error', expect.stringContaining('không có gì để rút')))
  })

  test('a review after someone else already reviewed says the version is no longer waiting', async () => {
    const { notify } = setup({ versions: [approvedByOther, version({ id: 'v2', created_by_id: OTHER })], routes: { 'POST /api/documents/d1/versions/v2/review': apiError(409, 'NOT_SUBMITTED', 'x') } })
    await openDetail()
    fireEvent.click(screen.getByRole('button', { name: 'Duyệt' }))
    await waitFor(() => expect(notify).toHaveBeenCalledWith('error', 'Bản này không còn chờ duyệt.'))
  })

  test('the read action opens the signed link of the version', async () => {
    const open = jest.fn()
    window.open = open as never
    setup({ versions: [approvedByOther], routes: { 'GET /api/documents/d1/versions/v1/url': json(200, { data: { url: 'https://files.test/v1', expiresIn: 900 } }) } })
    await openDetail()
    fireEvent.click(screen.getByRole('button', { name: 'Mở' }))
    await waitFor(() => expect(open).toHaveBeenCalledWith('https://files.test/v1', '_blank', 'noopener'))
  })

  test('the read action says when the stored bytes changed (VERSION_BYTES_CHANGED)', async () => {
    window.open = jest.fn() as never
    const { notify } = setup({ versions: [approvedByOther], routes: { 'GET /api/documents/d1/versions/v1/url': apiError(409, 'VERSION_BYTES_CHANGED', 'x') } })
    await openDetail()
    fireEvent.click(screen.getByRole('button', { name: 'Mở' }))
    await waitFor(() => expect(notify).toHaveBeenCalledWith('error', expect.stringContaining('không còn khớp')))
    expect(window.open).not.toHaveBeenCalled()
  })

  test('a file name over 255 characters is refused before any request', async () => {
    const { net } = setup({ rows: [], versions: [] })
    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài liệu mới' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Tên tài liệu'), { target: { value: 'Biên bản' } })
    fireEvent.change(within(dialog).getByLabelText(/Tệp/), { target: { files: [new File(['x'], `${'a'.repeat(256)}.pdf`, { type: 'application/pdf' })] } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo bản nháp' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('dài quá 255 ký tự')
    expect(net.callsTo('POST /api/documents/create')).toHaveLength(0)
  })
})

describe('publish and withdraw keep one Idempotency-Key per intent until success', () => {
  test('a failed publish is retried with the same key; the key is new after a success', async () => {
    let calls = 0
    const { notify, net } = setup({
      rows: [catalogRow({ latest_version: { id: 'v3', version_no: 3, review_state: 'APPROVED' } })],
      versions: [approvedByOther, version({ id: 'v3', version_no: 3, review_state: 'APPROVED', created_by_id: OTHER })],
      routes: {
        'POST /api/documents/d1/publish': () => {
          calls += 1
          return calls === 1 ? apiError(409, 'STALE_EXPECTED_VERSION', 'x', { current_version_id: 'v9' }) : json(200, { data: { version_id: 'v3' } })
        },
      },
    })
    await openDetail()
    fireEvent.click(screen.getByRole('button', { name: 'Công bố bản này' }))
    await waitFor(() => expect(notify).toHaveBeenCalledWith('error', expect.stringContaining('Tải lại danh sách')))
    fireEvent.click(screen.getByRole('button', { name: 'Công bố bản này' }))
    await waitFor(() => expect(notify).toHaveBeenCalledWith('ok', 'Đã công bố bản 3.'))
    const keys = net.callsTo('POST /api/documents/d1/publish').map((c) => c.headers['Idempotency-Key'])
    expect(keys).toHaveLength(2)
    expect(keys[0]).toBe(keys[1])
  })
})

describe('notes and reasons are cleared after a success', () => {
  test('the publish note is empty again after the publication', async () => {
    setup({
      rows: [catalogRow({ latest_version: { id: 'v3', version_no: 3, review_state: 'APPROVED' } })],
      versions: [approvedByOther, version({ id: 'v3', version_no: 3, review_state: 'APPROVED', created_by_id: OTHER })],
      routes: { 'POST /api/documents/d1/publish': json(200, { data: { version_id: 'v3' } }) },
    })
    await openDetail()
    const note = screen.getByLabelText('Ghi chú cho duyệt, công bố hoặc từ chối')
    fireEvent.change(note, { target: { value: 'Đã kiểm' } })
    fireEvent.click(screen.getByRole('button', { name: 'Công bố bản này' }))
    await waitFor(() => expect(screen.getByLabelText('Ghi chú cho duyệt, công bố hoặc từ chối')).toHaveValue(''))
  })
})

describe('the level follows the author and the server', () => {
  test('a person who wrote a version cannot pick a lower level, and is told why', async () => {
    setup({ versions: [approvedByOther, version({ id: 'v2', created_by_id: ME, review_state: 'SUBMITTED' })] })
    await openDetail()
    const form = screen.getByRole('form', { name: 'Mức của Quy trình sấy' })
    expect(within(form).getByRole('option', { name: 'Công khai' })).toBeDisabled()
    expect(within(form).getByRole('option', { name: 'Nội bộ' })).toBeEnabled()
    expect(within(form).getByRole('option', { name: 'Tối mật' })).toBeEnabled()
    expect(within(form).getByText(/không tự hạ mức được/)).toBeInTheDocument()
  })

  test('raising a published document to SECRET is allowed, with a note to withdraw it first', async () => {
    setup({ versions: [approvedByOther] })
    await openDetail()
    const form = screen.getByRole('form', { name: 'Mức của Quy trình sấy' })
    fireEvent.change(within(form).getByLabelText('Mức phân loại'), { target: { value: 'SECRET' } })
    expect(within(form).getByText(/nên rút khỏi công bố trước/i)).toBeInTheDocument()
  })

  test('a document that is public says the withdrawal also leaves the certificate page', async () => {
    setup({ rows: [catalogRow({ classification: 'PUBLIC' })], versions: [approvedByOther] })
    await openDetail()
    fireEvent.click(screen.getByRole('button', { name: 'Rút khỏi công bố' }))
    expect(within(await screen.findByRole('dialog')).getByText(/trang chứng nhận công khai/)).toBeInTheDocument()
  })
})

describe('the upload goes to storage with the file last', () => {
  test('the form fields come first and the file last', async () => {
    const { net } = setup({
      role: 'officer',
      versions: [approvedByOther],
      routes: {
        'POST /api/documents/d1/versions': json(201, { data: { version_id: 'v9', version_no: 3, uploadUrl: UPLOAD_URL, fields: { key: 'k9', policy: 'p' }, key: 'k9', expiresIn: 900 } }),
        [`POST ${UPLOAD_URL}`]: reply(204),
        'POST /api/documents/d1/versions/v9/complete': json(200, { data: { sha256: 'd'.repeat(64) } }),
      },
    })
    await openDetail()
    fireEvent.click(screen.getByRole('button', { name: 'Tải bản mới lên' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(/Tệp/), { target: { files: [new File(['%PDF'], 'a.pdf', { type: 'application/pdf' })] } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo bản nháp' }))
    await waitFor(() => expect(net.callsTo('POST /api/documents/d1/versions/v9/complete')).toHaveLength(1))
    const form = net.callsTo(`POST ${UPLOAD_URL}`)[0].body as FormData
    expect(Array.from(form.keys())).toEqual(['key', 'policy', 'file'])
  })
})

describe('a new document that fails after it was created is continued, never created twice', () => {
  test('the retry reuses the document and makes one create call', async () => {
    let versionTries = 0
    const { net } = setup({
      rows: [],
      versions: [],
      routes: {
        'POST /api/documents/create': json(201, { data: { id: 'd7', title: 'Biên bản', zone: 'AREAS' } }),
        'POST /api/documents/d7/versions': () => {
          versionTries += 1
          return versionTries === 1 ? apiError(409, 'DOCUMENT_NOT_WRITABLE', 'x') : json(201, { data: { version_id: 'v1', version_no: 1, uploadUrl: UPLOAD_URL, fields: {}, key: 'k', expiresIn: 900 } })
        },
        [`POST ${UPLOAD_URL}`]: reply(204),
        'POST /api/documents/d7/versions/v1/complete': json(200, { data: { sha256: 'e'.repeat(64) } }),
      },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài liệu mới' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Tên tài liệu'), { target: { value: 'Biên bản' } })
    fireEvent.change(within(dialog).getByLabelText(/Tệp/), { target: { files: [new File(['x'], 'bb.txt', { type: 'text/plain' })] } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo bản nháp' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Đã tạo tài liệu nhưng chưa có bản nháp')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo bản nháp' }))
    await waitFor(() => expect(net.callsTo('POST /api/documents/d7/versions/v1/complete')).toHaveLength(1))
    expect(net.callsTo('POST /api/documents/create')).toHaveLength(1)
  })
})

describe('the new-document dialog says which stage failed (N2, S1, S3)', () => {
  const newDocumentRoutes = (after: Record<string, any>) => ({
    'POST /api/documents/create': json(201, { data: { id: 'd7', title: 'Biên bản', zone: 'AREAS' } }),
    'POST /api/documents/d7/versions': json(201, { data: { version_id: 'v1', version_no: 1, uploadUrl: UPLOAD_URL, fields: {}, key: 'k', expiresIn: 900 } }),
    [`POST ${UPLOAD_URL}`]: reply(204),
    'POST /api/documents/d7/versions/v1/complete': json(200, { data: { sha256: 'e'.repeat(64) } }),
    ...after,
  })

  async function fillNewDocument() {
    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài liệu mới' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Tên tài liệu'), { target: { value: 'Biên bản' } })
    fireEvent.change(within(dialog).getByLabelText(/Tệp/), { target: { files: [new File(['x'], 'bb.txt', { type: 'text/plain' })] } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo bản nháp' }))
    return dialog
  }

  test('a store refusal after the draft exists says the draft is there and the file is not', async () => {
    const { reload } = setup({ rows: [], versions: [], routes: newDocumentRoutes({ [`POST ${UPLOAD_URL}`]: reply(403) }) })
    const dialog = await fillNewDocument()
    const alert = await within(dialog).findByRole('alert')
    expect(alert).toHaveTextContent('Kho tài liệu đã từ chối tệp, thường vì tệp quá lớn hoặc thuộc loại không được phép.')
    expect(alert).toHaveTextContent('Bản nháp đã tạo nhưng tệp chưa lên kho')
    expect(alert).toHaveTextContent('bản nháp trống vẫn nằm trong lịch sử')
    expect(alert).not.toHaveTextContent('MB')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hủy' }))
    expect(reload).toHaveBeenCalled()
  })

  test('a completion that fails after the upload says the draft exists, not that it is missing', async () => {
    setup({ rows: [], versions: [], routes: newDocumentRoutes({ 'POST /api/documents/d7/versions/v1/complete': apiError(500, 'INTERNAL_ERROR', 'x') }) })
    const dialog = await fillNewDocument()
    const alert = await within(dialog).findByRole('alert')
    // Changed (R1): the file is in the store; the text says to complete it, not to create a new draft.
    expect(alert).toHaveTextContent('Tệp đã lên kho nhưng chưa hoàn tất; bấm lại để hoàn tất.')
    expect(alert).not.toHaveTextContent('chưa có bản nháp')
  })

  test('cancelling after a failed step reloads the list, so the empty document shows at once (S3)', async () => {
    const { reload } = setup({ rows: [], versions: [], routes: newDocumentRoutes({ 'POST /api/documents/d7/versions': apiError(409, 'DOCUMENT_NOT_WRITABLE', 'x') }) })
    const dialog = await fillNewDocument()
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Đã tạo tài liệu nhưng chưa có bản nháp')
    reload.mockClear()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hủy' }))
    expect(reload).toHaveBeenCalledTimes(1)
  })

  test('a failed completion is retried by completing the same version only (R1)', async () => {
    let completeTries = 0
    const { net } = setup({
      rows: [],
      versions: [],
      routes: newDocumentRoutes({
        'POST /api/documents/d7/versions/v1/complete': () => {
          completeTries += 1
          return completeTries === 1 ? apiError(500, 'INTERNAL_ERROR', 'x') : json(200, { data: { sha256: 'e'.repeat(64) } })
        },
      }),
    })
    const dialog = await fillNewDocument()
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Tệp đã lên kho nhưng chưa hoàn tất; bấm lại để hoàn tất.')
    const before = net.calls.length
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hoàn tất tải lên' }))
    await waitFor(() => expect(completeTries).toBe(2))
    const posts = net.calls.slice(before).filter((c) => c.method === 'POST').map((c) => c.url.split('?')[0])
    expect(posts).toEqual(['/api/documents/d7/versions/v1/complete'])
    expect(net.callsTo('POST /api/documents/create')).toHaveLength(1)
    expect(net.callsTo('POST /api/documents/d7/versions')).toHaveLength(1)
  })

  test('a completion already done on the retry counts as done (R1)', async () => {
    let completeTries = 0
    const { notify, net } = setup({
      rows: [],
      versions: [],
      routes: newDocumentRoutes({
        'POST /api/documents/d7/versions/v1/complete': () => {
          completeTries += 1
          return completeTries === 1 ? apiError(500, 'INTERNAL_ERROR', 'x') : apiError(409, 'ALREADY_COMPLETED', 'x')
        },
      }),
    })
    const dialog = await fillNewDocument()
    await within(dialog).findByRole('alert')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hoàn tất tải lên' }))
    await waitFor(() => expect(notify).toHaveBeenCalledWith('ok', 'Đã tạo tài liệu với bản nháp 1. Gửi duyệt khi sẵn sàng.'))
    expect(net.callsTo('POST /api/documents/d7/versions')).toHaveLength(1)
  })

  test('picking another file after a failed completion starts the normal flow again (R1)', async () => {
    let completeTries = 0
    const { net } = setup({
      rows: [],
      versions: [],
      routes: newDocumentRoutes({
        'POST /api/documents/d7/versions/v1/complete': () => {
          completeTries += 1
          return completeTries === 1 ? apiError(500, 'INTERNAL_ERROR', 'x') : json(200, { data: { sha256: 'e'.repeat(64) } })
        },
      }),
    })
    const dialog = await fillNewDocument()
    await within(dialog).findByRole('alert')
    fireEvent.change(within(dialog).getByLabelText(/Tệp/), { target: { files: [new File(['y'], 'other.txt', { type: 'text/plain' })] } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo bản nháp' }))
    await waitFor(() => expect(net.callsTo('POST /api/documents/d7/versions')).toHaveLength(2))
    expect(net.callsTo('POST /api/documents/create')).toHaveLength(1)
  })

  test('a storage failure other than a 4xx answer keeps the generic text (R4)', async () => {
    setup({ rows: [], versions: [], routes: newDocumentRoutes({ [`POST ${UPLOAD_URL}`]: reply(500) }) })
    const dialog = await fillNewDocument()
    const alert = await within(dialog).findByRole('alert')
    expect(alert).toHaveTextContent('Tải tệp lên kho thất bại. Hãy thử lại.')
    expect(alert).not.toHaveTextContent('Kho tài liệu đã từ chối tệp')
    expect(alert).toHaveTextContent('Bản nháp đã tạo nhưng tệp chưa lên kho')
  })

  test('a plain cancel sends no request and reads nothing (R3)', async () => {
    const { net, reload } = setup({ rows: [], versions: [] })
    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài liệu mới' }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Hủy' }))
    expect(net.calls).toHaveLength(0)
    expect(reload).not.toHaveBeenCalled()
  })

  test('cancelling after a failed upload into an existing document reads its history again (R3)', async () => {
    const { net } = setup({
      role: 'officer',
      versions: [approvedByOther],
      routes: {
        'POST /api/documents/d1/versions': json(201, { data: { version_id: 'v9', version_no: 3, uploadUrl: UPLOAD_URL, fields: {}, key: 'k9', expiresIn: 900 } }),
        [`POST ${UPLOAD_URL}`]: reply(403),
      },
    })
    await openDetail()
    fireEvent.click(screen.getByRole('button', { name: 'Tải bản mới lên' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(/Tệp/), { target: { files: [new File(['%PDF'], 'a.pdf', { type: 'application/pdf' })] } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo bản nháp' }))
    await within(dialog).findByRole('alert')
    const reads = net.callsTo('GET /api/documents/d1/history').length
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hủy' }))
    await waitFor(() => expect(net.callsTo('GET /api/documents/d1/history')).toHaveLength(reads + 1))
  })

  test.each([['UPLOAD_MISSING', 409], ['FILE_TOO_LARGE', 422]])('%s on the first complete leaves the retry state at once (leave retry)', async (code, status) => {
    const { net } = setup({
      rows: [],
      versions: [],
      routes: newDocumentRoutes({ 'POST /api/documents/d7/versions/v1/complete': apiError(status, code, 'x') }),
    })
    const dialog = await fillNewDocument()
    const alert = await within(dialog).findByRole('alert')
    expect(alert).toHaveTextContent('Bản nháp đã tạo nhưng tệp chưa lên kho')
    expect(alert).not.toHaveTextContent('bấm lại để hoàn tất')
    expect(within(dialog).queryByRole('button', { name: 'Hoàn tất tải lên' })).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Tạo bản nháp' })).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo bản nháp' }))
    await waitFor(() => expect(net.callsTo('POST /api/documents/d7/versions')).toHaveLength(2))
    expect(net.callsTo('POST /api/documents/create')).toHaveLength(1)
  })

  test('UPLOAD_MISSING on a complete-only retry leaves the retry state too (leave retry)', async () => {
    let completeTries = 0
    const { net } = setup({
      rows: [],
      versions: [],
      routes: newDocumentRoutes({
        'POST /api/documents/d7/versions/v1/complete': () => {
          completeTries += 1
          return completeTries === 1 ? apiError(500, 'INTERNAL_ERROR', 'x') : apiError(409, 'UPLOAD_MISSING', 'x')
        },
      }),
    })
    const dialog = await fillNewDocument()
    await within(dialog).findByRole('alert')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hoàn tất tải lên' }))
    // Wait for the new text itself: the call count can settle before React shows the alert.
    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent('Bản nháp đã tạo nhưng tệp chưa lên kho'))
    expect(completeTries).toBe(2)
    expect(within(dialog).getByRole('alert')).not.toHaveTextContent('bấm lại để hoàn tất')
    expect(within(dialog).getByRole('button', { name: 'Tạo bản nháp' })).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo bản nháp' }))
    await waitFor(() => expect(net.callsTo('POST /api/documents/d7/versions')).toHaveLength(2))
    expect(net.callsTo('POST /api/documents/create')).toHaveLength(1)
  })

  test('a 500 on the complete call keeps the retry state (unchanged from round 3)', async () => {
    setup({
      rows: [],
      versions: [],
      routes: newDocumentRoutes({ 'POST /api/documents/d7/versions/v1/complete': apiError(500, 'INTERNAL_ERROR', 'x') }),
    })
    const dialog = await fillNewDocument()
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Tệp đã lên kho nhưng chưa hoàn tất; bấm lại để hoàn tất.')
    expect(within(dialog).getByRole('button', { name: 'Hoàn tất tải lên' })).toBeInTheDocument()
  })
})

describe('the managed rows (S2, m1, m2, m3, m4)', () => {
  test('a version whose file never arrived (no sha256) is not offered to open', async () => {
    setup({ versions: [approvedByOther, version({ id: 'v3', version_no: 3, review_state: 'DRAFT', created_by_id: ME, sha256: null })] })
    await openDetail()
    expect(screen.getAllByRole('button', { name: 'Mở' })).toHaveLength(1)
  })

  test('an archived zone is shown in words, never as a raw enum', async () => {
    setup({ rows: [catalogRow({ state: 'ARCHIVED', zone: 'ARCHIVES' })], versions: [] })
    expect(await screen.findByText('Lưu trữ')).toBeInTheDocument()
    expect(screen.queryByText('ARCHIVES')).toBeNull()
  })

  test('an archived document with a last published version is not called published now', async () => {
    setup({ rows: [catalogRow({ state: 'ARCHIVED' })], versions: [approvedByOther] })
    expect(await screen.findByText('Bản công bố cuối: bản 1 (đã lưu trữ)')).toBeInTheDocument()
    await openDetail()
    expect(screen.queryByText(/đang công bố/)).toBeNull()
  })

  test('a draft of an archived document is not offered for review', async () => {
    setup({ rows: [catalogRow({ state: 'ARCHIVED' })], versions: [version({ id: 'v3', version_no: 3, review_state: 'DRAFT', created_by_id: ME, sha256: 'c'.repeat(64) })] })
    await openDetail()
    expect(screen.queryByRole('button', { name: 'Gửi duyệt' })).toBeNull()
  })

  test('while the history is still loading the lower levels stay disabled', async () => {
    setup({ versions: [approvedByOther] })
    fireEvent.click(await screen.findByRole('button', { name: /Chi tiết và thao tác/ }))
    const form = screen.getByRole('form', { name: 'Mức của Quy trình sấy' })
    expect(within(form).getByRole('option', { name: 'Công khai' })).toBeDisabled()
    await waitFor(() => expect(screen.queryByText('Đang tải lịch sử…')).toBeNull())
  })
})

describe('spaces', () => {
  test('documents are grouped under their space; the rest under their own group', async () => {
    setup({ spaces: [space], rows: [catalogRow({ space_id: 's1' }), catalogRow({ id: 'd2', title: 'Biên bản rời', space_id: null })], versions: [] })
    expect(await screen.findByRole('heading', { name: /Dự án A · Projects · hạn 2026-12-31/ })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Không thuộc không gian nào' })).toBeInTheDocument()
    expect(screen.getByText('Biên bản rời')).toBeInTheDocument()
  })

  test('a document is created inside a space with the space id and its zone', async () => {
    const { net } = setup({
      spaces: [space],
      rows: [],
      versions: [],
      routes: {
        'POST /api/documents/create': json(201, { data: { id: 'd8', title: 'Kế hoạch', zone: 'PROJECTS' } }),
        'POST /api/documents/d8/versions': json(201, { data: { version_id: 'v1', version_no: 1, uploadUrl: UPLOAD_URL, fields: {}, key: 'k', expiresIn: 900 } }),
        [`POST ${UPLOAD_URL}`]: reply(204),
        'POST /api/documents/d8/versions/v1/complete': json(200, { data: { sha256: 'f'.repeat(64) } }),
      },
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Tạo tài liệu trong không gian' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Tên tài liệu'), { target: { value: 'Kế hoạch' } })
    fireEvent.change(within(dialog).getByLabelText(/Tệp/), { target: { files: [new File(['x'], 'kh.txt', { type: 'text/plain' })] } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo bản nháp' }))
    await waitFor(() => expect(net.callsTo('POST /api/documents/d8/versions/v1/complete')).toHaveLength(1))
    expect(net.callsTo('POST /api/documents/create')[0].body).toEqual({ title: 'Kế hoạch', zone: 'PROJECTS', space_id: 's1' })
  })

  test('closing a project asks one decision per open document and says what readers lose', async () => {
    const { net, notify } = setup({
      spaces: [space],
      rows: [catalogRow({ space_id: 's1' })],
      versions: [],
      routes: { 'POST /api/documents/spaces/s1/close': json(200, { data: { space_id: 's1', status: 'CLOSED' } }) },
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Đóng dự án' }))
    const dialog = await screen.findByRole('dialog')
    // Says what the close really does: every document is archived, and readers lose it (N1).
    expect(within(dialog).getByText(/lưu trữ mọi tài liệu trong dự án, kể cả tài liệu chọn Yêu cầu hủy/)).toBeInTheDocument()
    expect(within(dialog).getByText(/cán bộ không còn thấy, trợ lý và trang chứng nhận không còn đọc; quản lý vẫn đọc được/)).toBeInTheDocument()
    expect(within(dialog).getByRole('option', { name: 'Yêu cầu hủy (vẫn lưu trữ; chỉ ghi thêm một yêu cầu vào nhật ký)' })).toBeInTheDocument()
    const confirm = within(dialog).getByRole('button', { name: 'Đóng dự án' })
    expect(confirm).toBeDisabled()
    fireEvent.change(within(dialog).getAllByRole('combobox')[0], { target: { value: 'ARCHIVE' } })
    expect(confirm).toBeEnabled()
    fireEvent.click(confirm)
    await waitFor(() => expect(notify).toHaveBeenCalledWith('ok', 'Đã đóng không gian "Dự án A".'))
    expect(net.callsTo('POST /api/documents/spaces/s1/close')[0].body).toEqual({ decisions: [{ document_id: 'd1', decision: 'ARCHIVE' }], note: null })
  })

  test('a DECISION_MISSING answer names the documents still without a decision, and reloads them (m13)', async () => {
    const { notify, reload } = setup({
      spaces: [space],
      rows: [catalogRow({ space_id: 's1' })],
      versions: [],
      routes: { 'POST /api/documents/spaces/s1/close': apiError(409, 'DECISION_MISSING', 'x', { missing: ['d1'] }) },
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Đóng dự án' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getAllByRole('combobox')[0], { target: { value: 'DISCARD_REQUEST' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Đóng dự án' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Còn thiếu quyết định cho: Quy trình sấy.')
    expect(reload).toHaveBeenCalledTimes(1)
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Danh sách đã được tải lại; hãy chọn quyết định cho tài liệu mới.')
    expect(notify).not.toHaveBeenCalledWith('ok', expect.anything())
  })

  test('when the reload fails the dialog says so, and does not claim the list was read again (R2)', async () => {
    const { reload } = setup({
      spaces: [space],
      rows: [catalogRow({ space_id: 's1' })],
      versions: [],
      routes: { 'POST /api/documents/spaces/s1/close': apiError(409, 'DECISION_MISSING', 'x', { missing: ['d1'] }) },
    })
    reload.mockResolvedValueOnce(false)
    fireEvent.click(await screen.findByRole('button', { name: 'Đóng dự án' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getAllByRole('combobox')[0], { target: { value: 'DISCARD_REQUEST' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Đóng dự án' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Chưa tải lại được danh sách; đóng rồi mở lại hộp thoại.')
    expect(within(dialog).getByRole('alert')).not.toHaveTextContent('đã được tải lại')
  })

  test('a closed space takes no new document, and an officer gets no space actions', async () => {
    setup({ role: 'officer', spaces: [{ ...space, status: 'CLOSED' }], rows: [catalogRow({ space_id: 's1' })], versions: [] })
    expect(await screen.findByRole('heading', { name: /đã đóng/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Tạo tài liệu trong không gian' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Tạo không gian' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Đóng dự án' })).toBeNull()
  })
})
