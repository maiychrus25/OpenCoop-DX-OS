// SPDX-FileCopyrightText: 2026 OpenTea Developers
// SPDX-License-Identifier: MIT

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ManagedDocumentsPanel } from '@/components/features/document-lifecycle/ManagedDocumentsPanel'
import { apiError, catalogRow, fakeFetch, historyOf, json, ME, OTHER, reply, version } from '@/__tests__/fixtures/document-lifecycle-ui.fixture'

const UPLOAD_URL = 'https://storage.test/upload'

function setup(options: { role: 'manager' | 'officer'; rows?: Record<string, unknown>[]; spaces?: Record<string, unknown>[]; versions: Record<string, unknown>[]; current?: string | null; routes?: Record<string, any> }) {
  const notify = jest.fn()
  const reload = jest.fn(async () => undefined)
  const net = fakeFetch({
    'GET /api/documents/d1/history': json(200, { data: historyOf(options.versions, options.current === undefined ? 'v1' : options.current) }),
    ...(options.routes ?? {}),
  })
  global.fetch = net.fn as unknown as typeof fetch
  const utils = render(
    <ManagedDocumentsPanel role={options.role} userId={ME} documents={(options.rows ?? [catalogRow()]) as never} spaces={(options.spaces ?? []) as never} reload={reload} spacesFailed={false} notify={notify} />,
  )
  return { ...utils, notify, reload, net }
}

async function openDetail() {
  fireEvent.click(await screen.findByRole('button', { name: /Chi tiết và thao tác/ }))
  await waitFor(() => expect(screen.queryByText('Đang tải lịch sử…')).toBeNull())
}

const approvedByOther = version({ id: 'v1', version_no: 1, review_state: 'APPROVED', reviewed_by_id: 'u-mgr2' })

describe('actions follow who wrote the version and who is looking', () => {
  test('a manager reviews another person\'s submitted version, and never the own one', async () => {
    const { net } = setup({ role: 'manager', versions: [approvedByOther, version({ id: 'v2', created_by_id: OTHER })] })
    await openDetail()
    expect(screen.getByRole('button', { name: 'Duyệt' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Từ chối' })).toBeDisabled() // a rejection needs a note first
    expect(screen.queryByRole('button', { name: 'Công bố bản này' })).toBeNull() // v1 is the current version
    expect(net.callsTo('POST /api/documents/d1/versions/v2/review')).toHaveLength(0)
  })

  test('the author of a submitted version sees neither review nor publish on it', async () => {
    setup({ role: 'manager', rows: [catalogRow({ latest_version: { id: 'v2', version_no: 2, review_state: 'SUBMITTED' } })], versions: [approvedByOther, version({ id: 'v2', created_by_id: ME })] })
    await openDetail()
    expect(screen.queryByRole('button', { name: 'Duyệt' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Từ chối' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Gửi duyệt' })).toBeNull() // already submitted
  })

  test('a manager publishes an approved version written by someone else', async () => {
    const { net, notify, reload } = setup({
      role: 'manager',
      rows: [catalogRow({ latest_version: { id: 'v3', version_no: 3, review_state: 'APPROVED' } })],
      versions: [approvedByOther, version({ id: 'v3', version_no: 3, review_state: 'APPROVED', created_by_id: OTHER, reviewed_by_id: 'u-mgr2' })],
      routes: { 'POST /api/documents/d1/publish': json(200, { data: { version_id: 'v3' } }) },
    })
    await openDetail()
    fireEvent.click(screen.getByRole('button', { name: 'Công bố bản này' }))
    await waitFor(() => expect(notify).toHaveBeenCalledWith('ok', 'Đã công bố bản 3.'))
    const [call] = net.callsTo('POST /api/documents/d1/publish')
    expect(call.body).toEqual({ version_id: 'v3', expected_current_version_id: 'v1', note: null })
    expect(call.headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/)
    expect(reload).toHaveBeenCalled()
  })

  test('while the session is not known yet, a manager sees no review or publish action', async () => {
    global.fetch = fakeFetch({ 'GET /api/documents/d1/history': json(200, { data: historyOf([approvedByOther, version({ id: 'v2', created_by_id: OTHER })]) }) }).fn as unknown as typeof fetch
    render(<ManagedDocumentsPanel role="manager" userId={null} documents={[catalogRow()] as never} spaces={[]} reload={jest.fn()} spacesFailed={false} notify={jest.fn()} />)
    await openDetail()
    expect(screen.queryByRole('button', { name: 'Duyệt' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Từ chối' })).toBeNull()
  })

  test('an officer never sees review, publish, withdraw or the level form', async () => {
    setup({ role: 'officer', versions: [approvedByOther] })
    await openDetail()
    for (const name of ['Duyệt', 'Từ chối', 'Công bố bản này', 'Rút khỏi công bố', 'Lưu mức']) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    expect(screen.queryByRole('form', { name: /Mức của/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Tải bản mới lên' })).toBeEnabled()
  })
})

describe('the author\'s own draft', () => {
  test('an upload that was not completed offers "Hoàn tất tải lên", and the completed one offers "Gửi duyệt"', async () => {
    const draft = version({ id: 'v3', version_no: 3, review_state: 'DRAFT', created_by_id: ME, sha256: null, size_bytes: null })
    const { net, notify } = setup({ role: 'officer', versions: [approvedByOther, draft], routes: { 'POST /api/documents/d1/versions/v3/complete': json(200, { data: { sha256: 'c'.repeat(64) } }) } })
    await openDetail()
    fireEvent.click(screen.getByRole('button', { name: 'Hoàn tất tải lên' }))
    await waitFor(() => expect(notify).toHaveBeenCalledWith('ok', 'Đã hoàn tất tải lên bản 3.'))
    expect(net.callsTo('POST /api/documents/d1/versions/v3/complete')).toHaveLength(1)
  })

  test('the submit button goes to the submit route', async () => {
    const draft = version({ id: 'v3', version_no: 3, review_state: 'DRAFT', created_by_id: ME })
    const { net, notify } = setup({ role: 'officer', versions: [approvedByOther, draft], routes: { 'POST /api/documents/d1/versions/v3/submit': json(200, { data: { review_state: 'SUBMITTED' } }) } })
    await openDetail()
    fireEvent.click(screen.getByRole('button', { name: 'Gửi duyệt' }))
    await waitFor(() => expect(notify).toHaveBeenCalledWith('ok', 'Đã gửi bản 3 để duyệt.'))
    expect(net.callsTo('POST /api/documents/d1/versions/v3/submit')).toHaveLength(1)
  })
})

describe('refusals are shown in words', () => {
  test('SELF_APPROVAL_FORBIDDEN on a review asks for a second manager', async () => {
    const { notify } = setup({
      role: 'manager',
      versions: [approvedByOther, version({ id: 'v2', created_by_id: OTHER })],
      routes: { 'POST /api/documents/d1/versions/v2/review': apiError(403, 'SELF_APPROVAL_FORBIDDEN', 'x') },
    })
    await openDetail()
    fireEvent.click(screen.getByRole('button', { name: 'Duyệt' }))
    await waitFor(() => expect(notify).toHaveBeenCalledWith('error', expect.stringContaining('Cần một quản lý khác')))
  })

  test('a rejection sends the note and the decision', async () => {
    const { net } = setup({
      role: 'manager',
      versions: [approvedByOther, version({ id: 'v2', created_by_id: OTHER })],
      routes: { 'POST /api/documents/d1/versions/v2/review': json(200, { data: { review_state: 'REJECTED' } }) },
    })
    await openDetail()
    fireEvent.change(screen.getByLabelText('Ghi chú cho duyệt, công bố hoặc từ chối'), { target: { value: 'Thiếu chữ ký' } })
    fireEvent.click(screen.getByRole('button', { name: 'Từ chối' }))
    await waitFor(() => expect(net.callsTo('POST /api/documents/d1/versions/v2/review')).toHaveLength(1))
    expect(net.callsTo('POST /api/documents/d1/versions/v2/review')[0].body).toEqual({ decision: 'REJECTED', note: 'Thiếu chữ ký' })
  })

  test.each([
    ['UPLOAD_WINDOW_OPEN', { opens_at: '2026-12-04T03:00:00.000Z' }, new Date('2026-12-04T03:00:00.000Z').toLocaleString('vi-VN')],
    ['SECRET_NOT_PUBLISHABLE', {}, 'Tối mật không được công bố'],
    ['STALE_EXPECTED_VERSION', { current_version_id: 'v9' }, 'Tải lại danh sách'],
  ])('publishing refused with %s shows its own text', async (code, extra, fragment) => {
    const { notify } = setup({
      role: 'manager',
      versions: [approvedByOther, version({ id: 'v3', version_no: 3, review_state: 'APPROVED', created_by_id: OTHER })],
      routes: { 'POST /api/documents/d1/publish': apiError(409, code, 'x', extra) },
    })
    await openDetail()
    fireEvent.click(screen.getByRole('button', { name: 'Công bố bản này' }))
    await waitFor(() => expect(notify).toHaveBeenCalledWith('error', expect.stringContaining(fragment)))
  })
})

describe('withdrawal asks first and names what readers lose', () => {
  test('nothing is sent until the confirmation is pressed', async () => {
    const { net, notify } = setup({
      role: 'manager',
      versions: [approvedByOther],
      routes: { 'POST /api/documents/d1/withdraw': json(200, { data: { document_id: 'd1' } }) },
    })
    await openDetail()
    fireEvent.click(screen.getByRole('button', { name: 'Rút khỏi công bố' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/không còn đọc được bản 1/)).toBeInTheDocument()
    expect(net.callsTo('POST /api/documents/d1/withdraw')).toHaveLength(0)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rút khỏi công bố' }))
    await waitFor(() => expect(notify).toHaveBeenCalledWith('ok', 'Đã rút Quy trình sấy khỏi công bố.'))
    const [call] = net.callsTo('POST /api/documents/d1/withdraw')
    expect(call.body).toEqual({ expected_current_version_id: 'v1', note: null })
  })

  test('a document with no effective version offers no withdrawal', async () => {
    setup({ role: 'manager', rows: [catalogRow({ state: 'WITHDRAWN', current_version: null })], versions: [approvedByOther], current: null })
    await openDetail()
    expect(screen.queryByRole('button', { name: 'Rút khỏi công bố' })).toBeNull()
  })
})

describe('level', () => {
  test('a manager saves a level; no reason is sent unless one is typed', async () => {
    const { net, notify } = setup({ role: 'manager', versions: [approvedByOther], routes: { 'PUT /api/documents/d1/classification': json(200, { data: { classification: 'SECRET' } }) } })
    await openDetail()
    const form = screen.getByRole('form', { name: 'Mức của Quy trình sấy' })
    fireEvent.change(within(form).getByLabelText('Mức phân loại'), { target: { value: 'SECRET' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Lưu mức' }))
    await waitFor(() => expect(notify).toHaveBeenCalledWith('ok', 'Đã lưu mức Tối mật.'))
    expect(net.callsTo('PUT /api/documents/d1/classification')[0].body).toEqual({ classification: 'SECRET' })
  })

  test('lowering a level without a reason shows REASON_REQUIRED', async () => {
    const { notify } = setup({ role: 'manager', versions: [approvedByOther], routes: { 'PUT /api/documents/d1/classification': apiError(400, 'REASON_REQUIRED', 'x') } })
    await openDetail()
    const form = screen.getByRole('form', { name: 'Mức của Quy trình sấy' })
    fireEvent.change(within(form).getByLabelText('Mức phân loại'), { target: { value: 'PUBLIC' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Lưu mức' }))
    await waitFor(() => expect(notify).toHaveBeenCalledWith('error', 'Cần nêu lý do.'))
  })

  test('the author of a version who lowers the level is refused with SELF_APPROVAL_FORBIDDEN', async () => {
    const { notify } = setup({ role: 'manager', versions: [approvedByOther], routes: { 'PUT /api/documents/d1/classification': apiError(403, 'SELF_APPROVAL_FORBIDDEN', 'x') } })
    await openDetail()
    const form = screen.getByRole('form', { name: 'Mức của Quy trình sấy' })
    fireEvent.change(within(form).getByLabelText('Mức phân loại'), { target: { value: 'PUBLIC' } })
    fireEvent.change(within(form).getByLabelText('Lý do (cần khi hạ mức)'), { target: { value: 'Đã kiểm tra' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Lưu mức' }))
    await waitFor(() => expect(notify).toHaveBeenCalledWith('error', expect.stringContaining('Cần một quản lý khác')))
  })

  test('a document the API marks CONFIDENTIAL is shown as Mật, never as public', async () => {
    setup({ role: 'officer', rows: [catalogRow({ classification: 'CONFIDENTIAL' })], versions: [] })
    expect(await screen.findByText('Mật', { selector: 'span' })).toBeInTheDocument()
    expect(screen.queryByText('Công khai')).toBeNull()
  })
})

describe('uploading a new version', () => {
  const file = new File(['%PDF-1.4'], 'quy-trinh-2.pdf', { type: 'application/pdf' })
  const grant = { version_id: 'v9', version_no: 3, uploadUrl: UPLOAD_URL, fields: { key: 'k9', policy: 'p' }, key: 'k9', expiresIn: 900 }

  test('start, upload to storage with the signed fields, then complete', async () => {
    const { net, notify } = setup({
      role: 'officer',
      versions: [approvedByOther],
      routes: {
        'POST /api/documents/d1/versions': json(201, { data: grant }),
        [`POST ${UPLOAD_URL}`]: reply(204),
        'POST /api/documents/d1/versions/v9/complete': json(200, { data: { sha256: 'd'.repeat(64) } }),
      },
    })
    await openDetail()
    fireEvent.click(screen.getByRole('button', { name: 'Tải bản mới lên' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(/Tệp/), { target: { files: [file] } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo bản nháp' }))
    await waitFor(() => expect(notify).toHaveBeenCalledWith('ok', 'Đã tạo bản nháp mới. Gửi duyệt khi sẵn sàng.'))
    expect(net.callsTo('POST /api/documents/d1/versions')[0].body).toEqual({ file_name: 'quy-trinh-2.pdf', content_type: 'application/pdf' })
    expect(net.callsTo(`POST ${UPLOAD_URL}`)).toHaveLength(1)
    expect(net.callsTo('POST /api/documents/d1/versions/v9/complete')).toHaveLength(1)
  })

  test('a storage failure says the draft is not complete', async () => {
    setup({
      role: 'officer',
      versions: [approvedByOther],
      routes: {
        'POST /api/documents/d1/versions': json(201, { data: grant }),
        [`POST ${UPLOAD_URL}`]: reply(403),
      },
    })
    await openDetail()
    fireEvent.click(screen.getByRole('button', { name: 'Tải bản mới lên' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(/Tệp/), { target: { files: [file] } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo bản nháp' }))
    // Changed (S1): the store refused the file, said in words, without a number the screen cannot read.
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Kho tài liệu đã từ chối tệp, thường vì tệp quá lớn hoặc thuộc loại không được phép. Bản nháp đã tạo nhưng tệp chưa lên kho')
  })

  test('a refused type is shown from the API, with the document unchanged', async () => {
    setup({
      role: 'officer',
      versions: [approvedByOther],
      routes: { 'POST /api/documents/d1/versions': apiError(400, 'DOCUMENT_TYPE_NOT_ALLOWED', 'x') },
    })
    await openDetail()
    fireEvent.click(screen.getByRole('button', { name: 'Tải bản mới lên' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(/Tệp/), { target: { files: [file] } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo bản nháp' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Loại tệp này không được tải lên kho tài liệu. Tài liệu vẫn ở trạng thái cũ; thử lại.')
  })
})

test('a new document is created in a zone, then its first draft is uploaded', async () => {
  const { net, notify } = setup({
    role: 'manager',
    rows: [],
    versions: [],
    routes: {
      'POST /api/documents/create': json(201, { data: { id: 'd7', title: 'Biên bản', zone: 'RESOURCES' } }),
      'POST /api/documents/d7/versions': json(201, { data: { version_id: 'v1', version_no: 1, uploadUrl: UPLOAD_URL, fields: {}, key: 'k', expiresIn: 900 } }),
      [`POST ${UPLOAD_URL}`]: reply(204),
      'POST /api/documents/d7/versions/v1/complete': json(200, { data: { sha256: 'e'.repeat(64) } }),
    },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Tạo tài liệu mới' }))
  const dialog = await screen.findByRole('dialog')
  fireEvent.change(within(dialog).getByLabelText('Tên tài liệu'), { target: { value: 'Biên bản' } })
  fireEvent.change(within(dialog).getByLabelText('Ngăn'), { target: { value: 'RESOURCES' } })
  fireEvent.change(within(dialog).getByLabelText(/Tệp/), { target: { files: [new File(['x'], 'bb.txt', { type: 'text/plain' })] } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo bản nháp' }))
  await waitFor(() => expect(notify).toHaveBeenCalledWith('ok', 'Đã tạo tài liệu với bản nháp 1. Gửi duyệt khi sẵn sàng.'))
  expect(net.callsTo('POST /api/documents/create')[0].body).toEqual({ title: 'Biên bản', zone: 'RESOURCES' })
})

test('the list shows the rows the API returns, with no rule of its own (an archived row stays visible)', async () => {
  setup({ role: 'officer', rows: [catalogRow({ state: 'ARCHIVED', title: 'Hồ sơ cũ' })], versions: [] })
  expect(await screen.findByText('Hồ sơ cũ')).toBeInTheDocument()
  expect(screen.getByText('Đã lưu trữ')).toBeInTheDocument()
})

test('an empty list says what to do next', () => {
  setup({ role: 'manager', rows: [], versions: [] })
  expect(screen.getByText(/Chưa có tài liệu quản lý/)).toBeInTheDocument()
})
