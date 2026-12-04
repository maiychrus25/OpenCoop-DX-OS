/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with every migration applied, and only when QUICK_NOTES_TEST_DATABASE_URL is set
// (scripts/db-integration.sh sets it):
//   QUICK_NOTES_TEST_DATABASE_URL=postgresql://... npx jest src/__tests__/db/quick-notes-postgres.integration.test.ts
// It never runs in the normal suite, which has no database. Each test uses its own cooperative code; the rows it adds are removed at the end.

export {}

const url = process.env.QUICK_NOTES_TEST_DATABASE_URL
// The suite writes rows: it runs only against a database on this machine.
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('QUICK_NOTES_TEST_DATABASE_URL must point at 127.0.0.1 or localhost: this suite writes rows')
}
const maybe = url ? describe : describe.skip

maybe('personal quick notes on a real Postgres', () => {
  let prisma: import('@prisma/client').PrismaClient
  let service: import('@/application/notes/QuickNoteService').QuickNoteService
  let repo: import('@/infrastructure/db/notes/PostgresQuickNoteRepository').PostgresQuickNoteRepository
  type Owner = import('@/application/notes/QuickNoteService').NoteOwner

  const PREFIX = `QN${String(Date.now()).slice(-5)}`
  let n = 0
  const newHtx = () => `${PREFIX}${++n}`
  const owner = (htxCode: string, userId = 'user-a', role: Owner['role'] = 'manager'): Owner => ({ htxCode, userId, role })
  // Prisma puts the SQLSTATE and the constraint name in the error text.
  const rejectsWith = (run: Promise<unknown>, constraint: string) => expect(run).rejects.toThrow(new RegExp(`23514[\\s\\S]*${constraint}`))
  const rawInsert = (htx: string, content: string, tags: string[], state = 'inbox') =>
    prisma.$executeRaw`
      INSERT INTO platform.user_quick_notes (htx_code, owner_user_id, owner_role, content, tags, triage_state, data_status)
      VALUES (${htx}, 'user-a', 'manager', ${content}, ${tags}::text[], ${state}, 'real')`
  const auditOf = (id: string) =>
    prisma.$queryRaw<{ op: string; old_data: unknown; new_data: unknown }[]>`
      SELECT op, old_data, new_data FROM audit.events WHERE table_name = 'user_quick_notes' AND row_id = ${id} ORDER BY id`

  beforeAll(() => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    const { PostgresQuickNoteRepository } = require('@/infrastructure/db/notes/PostgresQuickNoteRepository')
    const { QuickNoteService } = require('@/application/notes/QuickNoteService')
    repo = new PostgresQuickNoteRepository()
    service = new QuickNoteService(repo)
  })

  afterAll(async () => {
    await prisma.$executeRaw`DELETE FROM platform.user_quick_notes WHERE htx_code LIKE ${PREFIX + '%'}`
    await prisma.$disconnect()
  })

  it('stores a note with its defaults and lists it newest first', async () => {
    const htx = newHtx()
    const first = await service.create(owner(htx), { content: 'một', tags: ['a'] })
    const second = await service.create(owner(htx), { content: 'hai' })
    expect(first).toMatchObject({ triageState: 'inbox', linkedTaskId: null, dataStatus: 'real', tags: ['a'] })
    expect((await service.list(owner(htx), {})).map((x) => x.content)).toEqual(['hai', 'một'])
    expect(second.tags).toEqual([])
  })

  it('keeps two users of one cooperative apart', async () => {
    const htx = newHtx()
    const note = await service.create(owner(htx, 'user-a'), { content: 'của A' })
    expect(await service.list(owner(htx, 'user-b'), {})).toEqual([])
    expect(await repo.find(owner(htx, 'user-b'), note.id)).toBeNull()
    expect(await repo.update(owner(htx, 'user-b'), note.id, { content: 'đè' })).toBeNull()
    expect((await service.list(owner(htx, 'user-a'), {})).map((x) => x.content)).toEqual(['của A'])
  })

  it('keeps one user in two cooperatives apart', async () => {
    const htxOne = newHtx()
    const htxTwo = newHtx()
    const note = await service.create(owner(htxOne), { content: 'HTX một' })
    expect(await service.list(owner(htxTwo), {})).toEqual([])
    expect(await repo.find(owner(htxTwo), note.id)).toBeNull()
    expect(await repo.update(owner(htxTwo), note.id, { triageState: 'archived' })).toBeNull()
  })

  it('keeps one user under two roles apart', async () => {
    const htx = newHtx()
    const note = await service.create(owner(htx, 'user-a', 'manager'), { content: 'trưởng HTX' })
    expect(await service.list(owner(htx, 'user-a', 'officer'), {})).toEqual([])
    expect(await repo.find(owner(htx, 'user-a', 'officer'), note.id)).toBeNull()
    expect(await repo.update(owner(htx, 'user-a', 'officer'), note.id, { content: 'đè' })).toBeNull()
  })

  it.each([
    ['another user', (htx: string) => owner(htx, 'user-b')],
    ['another cooperative', (htx: string) => owner(`${htx}X`)],
    ['another role', (htx: string) => owner(htx, 'user-a', 'accountant')],
  ])('an update through the repository by %s returns null and leaves the note as it was', async (_label, other) => {
    const htx = newHtx()
    const note = await service.create(owner(htx), { content: 'giữ nguyên', tags: ['cũ'] })
    expect(await repo.update(other(htx), note.id, { content: 'đã đổi', tags: ['mới'], triageState: 'archived' })).toBeNull()
    const back = (await repo.find(owner(htx), note.id))!
    expect(back).toMatchObject({ content: 'giữ nguyên', tags: ['cũ'], triageState: 'inbox' })
    expect(back.updatedAt).toBe(note.updatedAt)
  })

  it('archives instead of deleting, and the default list leaves archived notes out', async () => {
    const htx = newHtx()
    const note = await service.create(owner(htx), { content: 'bỏ đi' })
    expect((await service.archive(owner(htx), note.id)).triageState).toBe('archived')
    expect(await service.list(owner(htx), {})).toEqual([])
    expect((await service.list(owner(htx), { state: 'archived' })).map((x) => x.id)).toEqual([note.id])
    expect(await repo.find(owner(htx), note.id)).not.toBeNull()
  })

  it('refuses to move a converted note, in the service and in the statement', async () => {
    const htx = newHtx()
    const note = await service.create(owner(htx), { content: 'đã chuyển' })
    await prisma.$executeRaw`UPDATE platform.user_quick_notes SET triage_state = 'converted' WHERE id = ${note.id}::uuid`
    await expect(service.update(owner(htx), note.id, { state: 'archived' })).rejects.toThrow(/chuyển thành việc/)
    expect(await repo.update(owner(htx), note.id, { triageState: 'archived' })).toBeNull()
    expect((await service.update(owner(htx), note.id, { content: 'sửa chữ' })).triageState).toBe('converted')
  })

  describe('the CHECKs refuse what the API would never send', () => {
    it('1001 characters (and accepts 1000)', async () => {
      const htx = newHtx()
      await rejectsWith(rawInsert(htx, 'a'.repeat(1001), []), 'user_quick_notes_content_check')
      await rawInsert(htx, 'a'.repeat(1000), [])
      await rejectsWith(rawInsert(htx, '   ', []), 'user_quick_notes_content_check')
    })

    it('6 tags, an empty tag and a 33 character tag (and accepts 5 of 32)', async () => {
      const htx = newHtx()
      await rejectsWith(rawInsert(htx, 'x', ['1', '2', '3', '4', '5', '6']), 'user_quick_notes_tags_check')
      await rejectsWith(rawInsert(htx, 'x', ['  ']), 'user_quick_notes_tags_check')
      await rejectsWith(rawInsert(htx, 'x', ['b'.repeat(33)]), 'user_quick_notes_tags_check')
      await rawInsert(htx, 'x', Array(5).fill('b'.repeat(32)))
    })

    it('an unknown state, an unknown role and an unknown data status', async () => {
      const htx = newHtx()
      await rejectsWith(rawInsert(htx, 'x', [], 'done'), 'user_quick_notes_triage_state_check')
      await rejectsWith(
        prisma.$executeRaw`INSERT INTO platform.user_quick_notes (htx_code, owner_user_id, owner_role, content, data_status) VALUES (${htx}, 'u', 'farmer', 'x', 'real')`,
        'user_quick_notes_owner_role_check'
      )
      await rejectsWith(
        prisma.$executeRaw`INSERT INTO platform.user_quick_notes (htx_code, owner_user_id, owner_role, content, data_status) VALUES (${htx}, 'u', 'manager', 'x', 'guess')`,
        'user_quick_notes_data_status_check'
      )
    })
  })

  it('the audit rows of an insert and of an update contain neither the content nor the tags', async () => {
    const htx = newHtx()
    const secret = 'ghi chú rất riêng 0987654321'
    const note = await service.create(owner(htx), { content: secret, tags: ['nhãn-bí-mật'] })
    await service.update(owner(htx), note.id, { content: `${secret} (sửa)`, tags: ['nhãn-khác'], state: 'triaged' })
    const events = await auditOf(note.id)
    expect(events.map((e) => e.op)).toEqual(['INSERT', 'UPDATE'])
    const text = JSON.stringify(events)
    for (const leak of ['ghi chú rất riêng', '0987654321', 'nhãn-bí-mật', 'nhãn-khác', '(sửa)']) expect(text).not.toContain(leak)
    expect(events[1].new_data).toMatchObject({ content: '<redacted>', tags: '<redacted>', triage_state: 'triaged' })
    expect(events[1].old_data).toMatchObject({ content: '<redacted>', tags: '<redacted>', triage_state: 'inbox' })
  })
})
