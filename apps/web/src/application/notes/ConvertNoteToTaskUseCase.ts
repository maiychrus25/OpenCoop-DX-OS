// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { z } from 'zod'
import { evidenceDigest } from '@/domain/agent/evidence'
import type { StaffTask } from '@/domain/agent/ports/StaffTaskRepository'
import { formatAssigneeRef } from '@/domain/agent/staff-assignee'
import { ConflictError, NotFoundError, UnprocessableError } from '@/domain/errors'
import { isBeforeVnToday, TASK_PRIORITIES } from '@/domain/notes/note-to-task'
import type { Tenant } from '@/lib/api/tenant'
import type { CreateProposalUseCase } from '../agent/CreateProposalUseCase'
import type { DecideProposalUseCase } from '../agent/DecideProposalUseCase'
import { isRealDay } from '../agent/campaign/vn-day'
import type { NoteOwner, QuickNote, QuickNoteRepository } from './QuickNoteService'

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

/** The confirmed title and "done when" of the task, and nothing else: the assignee, the cooperative and the source come from the session and the note. */
export const noteToTaskBodySchema = z
  .object({
    title_vi: z.string().trim().min(1).max(120),
    priority: z.enum(TASK_PRIORITIES),
    due_date: z
      .string()
      .regex(DAY_RE)
      .refine(isRealDay, 'real date')
      .refine((day) => !isBeforeVnToday(day, new Date()), 'not before today'),
    done_when_vi: z.string().trim().min(1).max(300),
  })
  .strict()

export type NoteToTaskInput = z.infer<typeof noteToTaskBodySchema>

export interface NoteToTaskResult {
  /** True when this request made the task (201); false when the note was already converted (200). */
  created: boolean
  task: StaffTask
  note: QuickNote
}

export interface ConvertNoteToTaskDeps {
  notes: Pick<QuickNoteRepository, 'find'>
  tasks: { find(htxCode: string, id: string): Promise<StaffTask | null> }
  create: Pick<CreateProposalUseCase, 'execute'>
  decide: Pick<DecideProposalUseCase, 'execute'>
  /** Waits between the reads of a request that lost a race; tests inject one that waits for nothing. */
  sleep?: (ms: number) => Promise<void>
}

const WAIT_STEPS = 10
const WAIT_MS = 300

/**
 * "Chuyển thành việc" (WP06-02): the owner's note becomes a staff task for the owner, through the proposal machinery (a user-origin proposal of
 * kind `staff.task.self`, decided by the same person, so policy, audit and events run as for any proposal). One task per note: the proposal
 * dedupe, the note lock in the writing transaction and the unique index on the task are three lines; the loser of a race gets the same task.
 */
export class ConvertNoteToTaskUseCase {
  private readonly sleep: (ms: number) => Promise<void>

  constructor(private readonly deps: ConvertNoteToTaskDeps) {
    this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  }

  async execute(tenant: Tenant, owner: NoteOwner, noteId: string, input: NoteToTaskInput): Promise<NoteToTaskResult> {
    const note = await this.deps.notes.find(owner, noteId)
    if (!note) throw new NotFoundError('Không tìm thấy ghi chú.')
    if (note.triageState === 'converted') return this.alreadyConverted(owner, note)
    if (note.triageState === 'archived') throw new UnprocessableError('NOTE_ARCHIVED', 'Ghi chú đã lưu trữ, không chuyển thành việc được.')

    const userName = (tenant.userName ?? tenant.userId).slice(0, 80)
    const created = await this.deps.create.execute({
      htxCode: owner.htxCode,
      agent: 'assistant',
      kind: 'staff.task.self',
      payload: {
        note_id: noteId,
        title_vi: input.title_vi,
        priority: input.priority,
        due_date: input.due_date,
        done_when_vi: input.done_when_vi,
        assignee_ref: formatAssigneeRef('user', owner.userId),
        assignee_name: userName,
        data_status: note.dataStatus,
      },
      reasonVi: 'Chuyển ghi chú của chính người dùng thành việc của mình.',
      evidence: { rows: [], sha256: evidenceDigest([]) },
      origin: 'user',
      requestedBy: owner.userId,
      requestedByName: userName,
      requesterRole: owner.role,
      channel: 'web',
    })
    // Another request for this note is in flight: wait for its result, then answer with the same task.
    if (!created) return this.waitForWinner(owner, noteId)

    let outcome
    try {
      outcome = await this.deps.decide.execute({ proposalId: created.id, tenant, userName, decision: 'approve', channel: 'web' })
    } catch (error) {
      await this.cancel(tenant, userName, created.id)
      throw error
    }
    if (outcome.outcome === 'executed') {
      const answer = await this.read(owner, noteId)
      if (answer) return { ...answer, created: outcome.result.created === true }
    }
    // The decision did not make a task: maybe a request that was ahead of this one did.
    const converted = await this.read(owner, noteId)
    if (converted) return { ...converted, created: false }
    if (outcome.outcome !== 'failed') await this.cancel(tenant, userName, created.id)
    throw new UnprocessableError(
      'NOTE_TO_TASK_REFUSED',
      outcome.outcome === 'failed' ? outcome.error : 'Chưa chuyển được ghi chú thành việc. Vui lòng thử lại.'
    )
  }

  private async alreadyConverted(owner: NoteOwner, note: QuickNote): Promise<NoteToTaskResult> {
    const answer = await this.read(owner, note.id)
    if (!answer) throw new ConflictError('NOTE_TASK_MISSING', 'Ghi chú đã chuyển thành việc nhưng không tìm thấy việc.')
    return { ...answer, created: false }
  }

  private async waitForWinner(owner: NoteOwner, noteId: string): Promise<NoteToTaskResult> {
    for (let step = 0; step < WAIT_STEPS; step++) {
      await this.sleep(WAIT_MS)
      const answer = await this.read(owner, noteId)
      if (answer) return { ...answer, created: false }
    }
    throw new ConflictError('NOTE_TO_TASK_IN_PROGRESS', 'Đang chuyển ghi chú thành việc. Vui lòng thử lại sau ít giây.')
  }

  /** The note and its task, only when the note is converted and its task is found in this cooperative; the task is the one the note links to. */
  private async read(owner: NoteOwner, noteId: string): Promise<{ note: QuickNote; task: StaffTask } | null> {
    const note = await this.deps.notes.find(owner, noteId)
    if (!note || note.triageState !== 'converted' || !note.linkedTaskId) return null
    const task = await this.deps.tasks.find(owner.htxCode, note.linkedTaskId)
    return task ? { note, task } : null
  }

  /** A proposal that stayed open would block the next try for its hour and show in an approver's inbox, so the sender withdraws it. */
  private async cancel(tenant: Tenant, userName: string, proposalId: string): Promise<void> {
    try {
      await this.deps.decide.execute({ proposalId, tenant, userName, decision: 'reject', note: 'Không hoàn tất, người gửi huỷ.', channel: 'web' })
    } catch (error) {
      console.error('[ConvertNoteToTask] could not withdraw proposal', proposalId, error)
    }
  }
}
