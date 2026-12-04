/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ConvertNoteToTaskUseCase, noteToTaskBodySchema } from '@/application/notes/ConvertNoteToTaskUseCase'
import type { QuickNote } from '@/application/notes/QuickNoteService'
import type { StaffTask } from '@/domain/agent/ports/StaffTaskRepository'
import { ConflictError, NotFoundError, UnprocessableError } from '@/domain/errors'
import { isBeforeVnToday } from '@/domain/notes/note-to-task'
import type { Tenant } from '@/lib/api/tenant'

const NOTE_ID = '3f2b1c2e-8a5d-4c1b-9d57-0c8e8b0a1f11'
const tenant: Tenant = { userId: 'u1', role: 'manager', htxCode: 'TC', htxProfileId: 'h1', userName: 'Lan' }
const owner = { htxCode: 'TC', userId: 'u1', role: 'manager' as const }
const input = { title_vi: 'Gọi khách', priority: 'must' as const, due_date: '2099-01-01', done_when_vi: 'Khách xác nhận' }
const note = (over: Partial<QuickNote> = {}): QuickNote => ({ id: NOTE_ID, content: 'nội dung riêng', tags: [], triageState: 'inbox', linkedTaskId: null, dataStatus: 'real', createdAt: 'a', updatedAt: 'b', ...over })
const task = { id: 'task-1', titleVi: 'Gọi khách', assigneeKind: 'user', assigneeRef: 'u1' } as StaffTask

function setup(notes: QuickNote | null | (QuickNote | null)[]) {
  const reads = Array.isArray(notes) ? [...notes] : [notes]
  const deps = {
    notes: { find: jest.fn(async () => (reads.length > 1 ? reads.shift()! : reads[0])) },
    tasks: { find: jest.fn(async () => task) },
    create: { execute: jest.fn(async (_input: unknown) => ({ id: 'prop-1' }) as { id: string } | null) },
    decide: { execute: jest.fn() },
    sleep: jest.fn(async () => undefined),
  }
  return { deps, useCase: new ConvertNoteToTaskUseCase(deps as never) }
}
const converted = note({ triageState: 'converted', linkedTaskId: 'task-1' })

describe('noteToTaskBodySchema', () => {
  it('accepts the four fields and trims the texts', () => {
    expect(noteToTaskBodySchema.parse({ ...input, title_vi: '  Gọi khách  ' }).title_vi).toBe('Gọi khách')
  })
  it.each([
    ['an assignee', { assignee_ref: 'user:u2' }],
    ['a cooperative', { htx_code: 'OTHER' }],
    ['a source', { source_kind: 'x', source_id: 'y' }],
    ['a note state', { triage_state: 'converted' }],
  ])('refuses a body that names %s', (_n, extra) => {
    expect(noteToTaskBodySchema.safeParse({ ...input, ...extra }).success).toBe(false)
  })
  it.each([
    ['an empty title', { title_vi: ' ' }],
    ['a title of 121 characters', { title_vi: 'a'.repeat(121) }],
    ['a priority that is not one of the four', { priority: 'urgent' }],
    ['an empty done-when', { done_when_vi: '' }],
    ['a done-when of 301 characters', { done_when_vi: 'a'.repeat(301) }],
    ['a date that is not a day', { due_date: '2099-02-31' }],
    ['a date in another shape', { due_date: '01/01/2099' }],
    ['a day in the past', { due_date: '2020-01-01' }],
  ])('refuses %s', (_n, over) => {
    expect(noteToTaskBodySchema.safeParse({ ...input, ...over }).success).toBe(false)
  })
  it('takes the limits themselves: 120, 300 characters and all four priorities', () => {
    for (const priority of ['must', 'should', 'could', 'wont']) expect(noteToTaskBodySchema.safeParse({ ...input, priority }).success).toBe(true)
    expect(noteToTaskBodySchema.safeParse({ ...input, title_vi: 'a'.repeat(120), done_when_vi: 'b'.repeat(300) }).success).toBe(true)
  })
})

describe('isBeforeVnToday: the Vietnam day, not the UTC day', () => {
  // 2026-12-04 17:00 UTC is 2026-12-05 00:00 in Vietnam.
  it('treats the Vietnam day as today from its first minute', () => {
    const justAfterMidnight = new Date('2026-12-04T17:00:00Z')
    expect(isBeforeVnToday('2026-12-04', justAfterMidnight)).toBe(true)
    expect(isBeforeVnToday('2026-12-05', justAfterMidnight)).toBe(false)
  })
  it('still treats the day as today in its last minute', () => {
    const justBeforeMidnight = new Date('2026-12-04T16:59:00Z')
    expect(isBeforeVnToday('2026-12-04', justBeforeMidnight)).toBe(false)
    expect(isBeforeVnToday('2026-12-03', justBeforeMidnight)).toBe(true)
  })
})

describe('ConvertNoteToTaskUseCase', () => {
  it('404 when the note is not the caller\'s (the repository found nothing); no proposal is made', async () => {
    const { deps, useCase } = setup(null)
    await expect(useCase.execute(tenant, owner, NOTE_ID, input)).rejects.toThrow(NotFoundError)
    expect(deps.create.execute).not.toHaveBeenCalled()
  })

  it('422 for an archived note; no proposal is made', async () => {
    const { deps, useCase } = setup(note({ triageState: 'archived' }))
    await expect(useCase.execute(tenant, owner, NOTE_ID, input)).rejects.toMatchObject({ code: 'NOTE_ARCHIVED' })
    expect(deps.create.execute).not.toHaveBeenCalled()
  })

  it('a converted note answers with its task and writes nothing', async () => {
    const { deps, useCase } = setup(converted)
    const answer = await useCase.execute(tenant, owner, NOTE_ID, input)
    expect(answer).toMatchObject({ created: false, task, note: converted })
    expect(deps.create.execute).not.toHaveBeenCalled()
    expect(deps.decide.execute).not.toHaveBeenCalled()
    expect(deps.tasks.find).toHaveBeenCalledWith('TC', 'task-1')
  })

  it('a converted note whose task cannot be found is a 409, not a 500', async () => {
    const { deps, useCase } = setup(converted)
    deps.tasks.find.mockResolvedValue(null as never)
    await expect(useCase.execute(tenant, owner, NOTE_ID, input)).rejects.toThrow(ConflictError)
  })

  it('makes a user-origin proposal for the owner, decides it as the same person, and answers created', async () => {
    const { deps, useCase } = setup([note(), converted])
    deps.decide.execute.mockResolvedValue({ outcome: 'executed', result: { task_id: 'task-1', created: true } })
    const answer = await useCase.execute(tenant, owner, NOTE_ID, input)
    expect(answer).toMatchObject({ created: true, task })
    const made = deps.create.execute.mock.calls[0][0] as unknown as Record<string, unknown>
    // Never counted in an AI acceptance rate: the origin is the person's.
    expect(made).toMatchObject({ kind: 'staff.task.self', origin: 'user', requestedBy: 'u1', requesterRole: 'manager', htxCode: 'TC' })
    expect(made.payload).toEqual({
      note_id: NOTE_ID, title_vi: 'Gọi khách', priority: 'must', due_date: '2099-01-01', done_when_vi: 'Khách xác nhận',
      assignee_ref: 'user:u1', assignee_name: 'Lan',
    })
    expect(deps.decide.execute).toHaveBeenCalledWith(expect.objectContaining({ proposalId: 'prop-1', tenant, decision: 'approve' }))
  })

  it('never copies the content of the note into the proposal', async () => {
    const { deps, useCase } = setup([note({ content: 'chuỗi-bí-mật' }), converted])
    deps.decide.execute.mockResolvedValue({ outcome: 'executed', result: { task_id: 'task-1', created: true } })
    await useCase.execute(tenant, owner, NOTE_ID, input)
    expect(JSON.stringify(deps.create.execute.mock.calls)).not.toContain('chuỗi-bí-mật')
  })

  it('does not send a data status in the payload: the writing transaction takes it from the locked note', async () => {
    const { deps, useCase } = setup([note({ dataStatus: 'synthetic' }), converted])
    deps.decide.execute.mockResolvedValue({ outcome: 'executed', result: { task_id: 'task-1', created: true } })
    await useCase.execute(tenant, owner, NOTE_ID, input)
    expect((deps.create.execute.mock.calls[0][0] as unknown as { payload: object }).payload).not.toHaveProperty('data_status')
  })

  it('answers 200-style (created false) when the decision only linked an existing task', async () => {
    const { deps, useCase } = setup([note(), converted])
    deps.decide.execute.mockResolvedValue({ outcome: 'executed', result: { task_id: 'task-1', created: false } })
    expect((await useCase.execute(tenant, owner, NOTE_ID, input)).created).toBe(false)
  })

  it('the loser of a race (proposal already in flight) waits and answers with the same task', async () => {
    const { deps, useCase } = setup([note(), note(), converted])
    deps.create.execute.mockResolvedValue(null)
    const answer = await useCase.execute(tenant, owner, NOTE_ID, input)
    expect(answer).toMatchObject({ created: false, task })
    expect(deps.decide.execute).not.toHaveBeenCalled()
    expect(deps.sleep).toHaveBeenCalled()
  })

  it('a loser that never sees the task gets a 409, not a 500', async () => {
    const { deps, useCase } = setup(note())
    deps.create.execute.mockResolvedValue(null)
    await expect(useCase.execute(tenant, owner, NOTE_ID, input)).rejects.toMatchObject({ code: 'NOTE_TO_TASK_IN_PROGRESS' })
  })

  it('a decision that failed because a request ahead of it already converted the note answers with that task', async () => {
    const { deps, useCase } = setup([note(), converted])
    deps.decide.execute.mockResolvedValue({ outcome: 'failed', error: 'Ghi chú này đã chuyển thành việc.' })
    expect(await useCase.execute(tenant, owner, NOTE_ID, input)).toMatchObject({ created: false, task })
  })

  it('a decision that failed with no task is a 422 with the reason, and the proposal is not cancelled again', async () => {
    const { deps, useCase } = setup(note())
    deps.decide.execute.mockResolvedValue({ outcome: 'failed', error: 'Không tìm thấy ghi chú.' })
    await expect(useCase.execute(tenant, owner, NOTE_ID, input)).rejects.toThrow(new UnprocessableError('NOTE_TO_TASK_REFUSED', 'Không tìm thấy ghi chú.'))
    expect(deps.decide.execute).toHaveBeenCalledTimes(1)
  })

  it.each(['policy_blocked', 'self_approval', 'check_unavailable'])('withdraws the proposal when the decision was %s, so it neither lingers nor blocks a retry', async (name) => {
    const { deps, useCase } = setup(note())
    deps.decide.execute.mockResolvedValueOnce({ outcome: name }).mockResolvedValueOnce({ outcome: 'rejected' })
    await expect(useCase.execute(tenant, owner, NOTE_ID, input)).rejects.toMatchObject({ code: 'NOTE_TO_TASK_REFUSED' })
    expect(deps.decide.execute).toHaveBeenLastCalledWith(expect.objectContaining({ proposalId: 'prop-1', decision: 'reject' }))
  })

  it('withdraws the proposal and rethrows when the decision itself throws', async () => {
    const { deps, useCase } = setup(note())
    const boom = new Error('boom')
    deps.decide.execute.mockRejectedValueOnce(boom).mockResolvedValueOnce({ outcome: 'rejected' })
    await expect(useCase.execute(tenant, owner, NOTE_ID, input)).rejects.toBe(boom)
    expect(deps.decide.execute).toHaveBeenLastCalledWith(expect.objectContaining({ decision: 'reject' }))
  })
})
