/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NotFoundError, UnprocessableError, ValidationError } from '@/domain/errors'
import { QuickNoteService, type NoteOwner, type NotePatch, type QuickNote, type QuickNoteRepository } from '@/application/notes/QuickNoteService'

// An in-memory repository that applies the same owner rule as the SQL: a note is visible only to its whole owner.
class FakeRepo implements QuickNoteRepository {
  rows: { owner: NoteOwner; note: QuickNote }[] = []
  calls: string[] = []
  private mine = (o: NoteOwner, id: string) =>
    this.rows.find((r) => r.note.id === id && r.owner.htxCode === o.htxCode && r.owner.userId === o.userId && r.owner.role === o.role)
  async insert(owner: NoteOwner, n: { content: string; tags: string[]; dataStatus: 'real' | 'synthetic' | 'insufficient_evidence' }) {
    this.calls.push('insert')
    const note: QuickNote = { id: `n${this.rows.length + 1}`, ...n, triageState: 'inbox', linkedTaskId: null, createdAt: 't', updatedAt: 't' }
    this.rows.push({ owner, note })
    return note
  }
  async find(owner: NoteOwner, id: string) {
    return this.mine(owner, id)?.note ?? null
  }
  async list(owner: NoteOwner, f: { state: string | null; limit: number; offset: number }) {
    this.calls.push(`list ${f.state} ${f.limit} ${f.offset}`)
    return this.rows.filter((r) => r.owner.htxCode === owner.htxCode && r.owner.userId === owner.userId && r.owner.role === owner.role).map((r) => r.note)
  }
  async update(owner: NoteOwner, id: string, p: NotePatch) {
    this.calls.push('update')
    const row = this.mine(owner, id)
    if (!row) return null
    row.note = { ...row.note, ...(p.content !== undefined && { content: p.content }), ...(p.tags && { tags: p.tags }), ...(p.triageState && { triageState: p.triageState }) }
    return row.note
  }
}

const me: NoteOwner = { htxCode: 'TC', userId: 'u1', role: 'manager' }
const setup = () => {
  const repo = new FakeRepo()
  return { repo, svc: new QuickNoteService(repo) }
}

describe('create', () => {
  it('stores the trimmed text and tags as real data', async () => {
    const { svc } = setup()
    expect(await svc.create(me, { content: '  gọi khách  ', tags: [' a '] })).toMatchObject({ content: 'gọi khách', tags: ['a'], triageState: 'inbox', dataStatus: 'real', linkedTaskId: null })
  })
  it('refuses an empty note, an over-long note and 6 tags without touching the repository', async () => {
    const { svc, repo } = setup()
    await expect(svc.create(me, { content: '  ' })).rejects.toThrow(ValidationError)
    await expect(svc.create(me, { content: 'a'.repeat(1001) })).rejects.toThrow(ValidationError)
    await expect(svc.create(me, { content: 'a', tags: Array(6).fill('x') })).rejects.toThrow(ValidationError)
    expect(repo.calls).toEqual([])
  })
})

describe('isolation', () => {
  const others: [string, NoteOwner][] = [
    ['another user', { ...me, userId: 'u2' }],
    ['another cooperative', { ...me, htxCode: 'OTHER' }],
    ['the same user under another role', { ...me, role: 'officer' }],
  ]
  it.each(others)('hides a note from %s: not in the list, 404 on update and archive', async (_label, other) => {
    const { svc } = setup()
    const note = await svc.create(me, { content: 'riêng tư' })
    expect(await svc.list(other, {})).toEqual([])
    await expect(svc.update(other, note.id, { content: 'x' })).rejects.toThrow(NotFoundError)
    await expect(svc.archive(other, note.id)).rejects.toThrow(NotFoundError)
    expect((await svc.list(me, {}))[0].content).toBe('riêng tư')
  })
})

describe('list', () => {
  it('defaults to 50 from 0 and accepts the bounds', async () => {
    const { svc, repo } = setup()
    await svc.list(me, {})
    await svc.list(me, { state: 'waiting', limit: 100, offset: 10 })
    expect(repo.calls).toEqual(['list null 50 0', 'list waiting 100 10'])
  })
  it.each([[0, 0], [101, 0], [1.5, 0], [10, -1]])('refuses limit %s offset %s', async (limit, offset) => {
    const { svc } = setup()
    await expect(svc.list(me, { limit, offset })).rejects.toThrow(ValidationError)
  })
})

describe('update and archive', () => {
  it('changes content, tags and state', async () => {
    const { svc } = setup()
    const note = await svc.create(me, { content: 'a' })
    expect(await svc.update(me, note.id, { content: ' b ', tags: ['t'], state: 'waiting' })).toMatchObject({ content: 'b', tags: ['t'], triageState: 'waiting' })
  })
  it('refuses an empty patch, converted, an unknown state and an invalid text', async () => {
    const { svc } = setup()
    const note = await svc.create(me, { content: 'a' })
    await expect(svc.update(me, note.id, {})).rejects.toThrow(ValidationError)
    await expect(svc.update(me, note.id, { state: 'converted' })).rejects.toThrow(UnprocessableError)
    await expect(svc.update(me, note.id, { state: 'done' })).rejects.toThrow(ValidationError)
    await expect(svc.update(me, note.id, { content: '' })).rejects.toThrow(ValidationError)
  })
  it('archive sets archived and nothing is removed', async () => {
    const { svc, repo } = setup()
    const note = await svc.create(me, { content: 'a' })
    expect((await svc.archive(me, note.id)).triageState).toBe('archived')
    expect(repo.rows).toHaveLength(1)
  })
  it('does not move a converted note, but still lets its text change', async () => {
    const { svc, repo } = setup()
    const note = await svc.create(me, { content: 'a' })
    repo.rows[0].note.triageState = 'converted'
    await expect(svc.update(me, note.id, { state: 'archived' })).rejects.toThrow(UnprocessableError)
    await expect(svc.archive(me, note.id)).rejects.toThrow(UnprocessableError)
    expect((await svc.update(me, note.id, { content: 'b' })).triageState).toBe('converted')
  })
  it('answers not found when the row vanishes between the read and the write', async () => {
    const { svc, repo } = setup()
    const note = await svc.create(me, { content: 'a' })
    repo.update = async () => null
    await expect(svc.update(me, note.id, { content: 'b' })).rejects.toThrow(NotFoundError)
  })
})
