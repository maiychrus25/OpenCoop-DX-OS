/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { POST } from '@/app/api/workspace/notes/[id]/to-task/route'
import { NotFoundError, UnprocessableError } from '@/domain/errors'
import { requireTenant } from '@/lib/api/tenant'

const useCase = { execute: jest.fn() }
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/application/notes/note-to-task-services', () => ({ convertNoteToTask: () => useCase }))

const ID = '3f2b1c2e-8a5d-4c1b-9d57-0c8e8b0a1f11'
const ctx = { params: Promise.resolve({ id: ID }) }
const BODY = { title_vi: 'Gọi khách', priority: 'must', due_date: '2099-01-01', done_when_vi: 'Khách xác nhận' }
const send = (body?: unknown, context: unknown = ctx) =>
  POST(new Request(`http://web/api/workspace/notes/${ID}/to-task`, { method: 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), context as never)
const as = (role: string) => (requireTenant as jest.Mock).mockResolvedValue({ userId: 'u1', role, htxCode: 'TC', htxProfileId: 'p1', userName: 'Lan' })
const TASK = {
  id: 'task-1', titleVi: 'Gọi khách', noteVi: 'Khách xác nhận', dueDate: '2099-01-01', priority: 'must', status: 'open', assigneeKind: 'user', assigneeRef: 'u1',
  assigneeName: 'Lan', sourceKind: 'workspace.note', dataStatus: 'real', createdAt: new Date('2026-12-04T00:00:00Z'),
}
const NOTE = { id: ID, content: 'x', tags: [], triageState: 'converted', linkedTaskId: 'task-1', dataStatus: 'real', createdAt: 'a', updatedAt: 'b' }

beforeEach(() => {
  jest.resetAllMocks()
  process.env.DXOS_QUICK_NOTES = '1'
  as('manager')
  useCase.execute.mockResolvedValue({ created: true, task: TASK, note: NOTE })
})
afterAll(() => {
  delete process.env.DXOS_QUICK_NOTES
})

describe('POST /api/workspace/notes/[id]/to-task', () => {
  it('answers 404 with the switch off, before the session or the use case is touched', async () => {
    delete process.env.DXOS_QUICK_NOTES
    expect((await send(BODY)).status).toBe(404)
    expect(requireTenant).not.toHaveBeenCalled()
    expect(useCase.execute).not.toHaveBeenCalled()
  })

  it('answers 404 for any other value of the switch', async () => {
    process.env.DXOS_QUICK_NOTES = '0'
    expect((await send(BODY)).status).toBe(404)
    expect(requireTenant).not.toHaveBeenCalled()
  })

  it('refuses a farmer with 403 and never reaches the use case', async () => {
    as('farmer')
    expect((await send(BODY)).status).toBe(403)
    expect(useCase.execute).not.toHaveBeenCalled()
  })

  it.each(['manager', 'officer', 'accountant'])('lets %s in, with the owner taken from the session', async (role) => {
    as(role)
    expect((await send(BODY)).status).toBe(201)
    const [tenant, owner, noteId, body] = useCase.execute.mock.calls[0]
    expect(tenant).toMatchObject({ userId: 'u1', role })
    expect(owner).toEqual({ htxCode: 'TC', userId: 'u1', role })
    expect(noteId).toBe(ID)
    expect(body).toEqual(BODY)
  })

  it('answers 201 with the task and the note when the task was made, 200 when the note was already converted', async () => {
    const made = await send(BODY)
    expect(made.status).toBe(201)
    expect(await made.json()).toEqual({
      data: {
        task: {
          id: 'task-1', title_vi: 'Gọi khách', note_vi: 'Khách xác nhận', due_date: '2099-01-01', priority: 'must', status: 'open', assignee_ref: 'user:u1',
          assignee_name: 'Lan', source_kind: 'workspace.note', data_status: 'real', created_at: '2026-12-04T00:00:00.000Z',
        },
        note: NOTE,
      },
    })
    useCase.execute.mockResolvedValue({ created: false, task: TASK, note: NOTE })
    expect((await send(BODY)).status).toBe(200)
  })

  it.each([
    ['an assignee', { ...BODY, assignee_ref: 'user:u2' }],
    ['a cooperative', { ...BODY, htx_code: 'OTHER' }],
    ['a source', { ...BODY, source_id: 'note:x' }],
    ['no title', { ...BODY, title_vi: '' }],
    ['a priority outside the four', { ...BODY, priority: 'urgent' }],
    ['a day in the past', { ...BODY, due_date: '2020-01-01' }],
    ['no body at all', undefined],
  ])('answers 400 for %s and never reaches the use case', async (_name, body) => {
    expect((await send(body)).status).toBe(400)
    expect(useCase.execute).not.toHaveBeenCalled()
  })

  it('answers 404 for a malformed note id', async () => {
    expect((await send(BODY, { params: Promise.resolve({ id: 'not-a-uuid' }) })).status).toBe(404)
    expect(useCase.execute).not.toHaveBeenCalled()
  })

  it('answers 404 for a note that is not the caller\'s, with no hint', async () => {
    useCase.execute.mockRejectedValue(new NotFoundError('Không tìm thấy ghi chú.'))
    const response = await send(BODY)
    expect(response.status).toBe(404)
    expect(JSON.stringify(await response.json())).not.toMatch(/u2|OTHER|owner/)
  })

  it('answers 422 for an archived note', async () => {
    useCase.execute.mockRejectedValue(new UnprocessableError('NOTE_ARCHIVED', 'Ghi chú đã lưu trữ, không chuyển thành việc được.'))
    expect((await send(BODY)).status).toBe(422)
  })
})
