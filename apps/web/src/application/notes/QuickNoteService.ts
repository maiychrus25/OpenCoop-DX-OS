// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NotFoundError, ValidationError } from '@/domain/errors'
import type { DataProvenance } from '@/domain/shared/data-provenance'
import {
  assertStateChangeAllowed,
  normalizeContent,
  normalizeTags,
  PAGE_SIZE_DEFAULT,
  PAGE_SIZE_MAX,
  parseClientState,
  type ClientState,
  type QuickNoteRole,
  type TriageState,
} from '@/domain/notes/quick-note-rules'

/** Whose notes these are: always taken from the session, never from the request. */
export type NoteOwner = { htxCode: string; userId: string; role: QuickNoteRole }

export type QuickNote = {
  id: string
  content: string
  tags: string[]
  triageState: TriageState
  linkedTaskId: string | null
  dataStatus: DataProvenance
  createdAt: string
  updatedAt: string
}

export type NotePatch = { content?: string; tags?: string[]; triageState?: ClientState }

export interface QuickNoteRepository {
  insert(owner: NoteOwner, note: { content: string; tags: string[]; dataStatus: DataProvenance }): Promise<QuickNote>
  /** `null` when the note is not this owner's (another user, cooperative or role look the same as a missing note). */
  find(owner: NoteOwner, id: string): Promise<QuickNote | null>
  list(owner: NoteOwner, filter: { state: TriageState | null; limit: number; offset: number }): Promise<QuickNote[]>
  update(owner: NoteOwner, id: string, patch: NotePatch): Promise<QuickNote | null>
}

/** Personal quick notes (WP06-02). Every call is bound to one owner; a note of anyone else answers as not found. Nothing here logs note text. */
export class QuickNoteService {
  constructor(private readonly notes: QuickNoteRepository) {}

  async create(owner: NoteOwner, input: { content: string; tags?: string[] }): Promise<QuickNote> {
    // What a person typed is real data, not a sample.
    return this.notes.insert(owner, { content: normalizeContent(input.content), tags: normalizeTags(input.tags ?? []), dataStatus: 'real' })
  }

  /** Newest first. Without a state the archived notes are left out (archiving is how a note is removed); ask for `archived` to see them. */
  async list(owner: NoteOwner, filter: { state?: TriageState; limit?: number; offset?: number }): Promise<QuickNote[]> {
    const limit = filter.limit ?? PAGE_SIZE_DEFAULT
    const offset = filter.offset ?? 0
    if (!Number.isInteger(limit) || limit < 1 || limit > PAGE_SIZE_MAX) throw new ValidationError(`limit phải từ 1 đến ${PAGE_SIZE_MAX}.`)
    if (!Number.isInteger(offset) || offset < 0) throw new ValidationError('offset không hợp lệ.')
    return this.notes.list(owner, { state: filter.state ?? null, limit, offset })
  }

  async update(owner: NoteOwner, id: string, input: { content?: string; tags?: string[]; state?: string }): Promise<QuickNote> {
    const patch: NotePatch = {}
    if (input.content !== undefined) patch.content = normalizeContent(input.content)
    if (input.tags !== undefined) patch.tags = normalizeTags(input.tags)
    if (input.state !== undefined) patch.triageState = parseClientState(input.state)
    if (Object.keys(patch).length === 0) throw new ValidationError('Không có gì để cập nhật.')
    const current = await this.notes.find(owner, id)
    if (!current) throw new NotFoundError('Không tìm thấy ghi chú.')
    if (patch.triageState !== undefined) assertStateChangeAllowed(current.triageState)
    const updated = await this.notes.update(owner, id, patch)
    if (!updated) throw new NotFoundError('Không tìm thấy ghi chú.')
    return updated
  }

  /** DELETE archives: nothing is hard-deleted in this wave. */
  archive(owner: NoteOwner, id: string): Promise<QuickNote> {
    return this.update(owner, id, { state: 'archived' })
  }
}
