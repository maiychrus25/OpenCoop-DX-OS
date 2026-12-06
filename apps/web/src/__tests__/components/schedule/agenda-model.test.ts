// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { addDays, groupAgenda, vietnamDayKey } from '@/components/features/schedule/agenda-model'
import type { StaffTaskItem } from '@/components/features/staff-tasks/types'

const task = (id: string, due: string, status: StaffTaskItem['status'] = 'open'): StaffTaskItem => ({
  id, title_vi: `Việc ${id}`, note_vi: null, due_date: due, status, assignee_ref: 'user:u1', assignee_name: 'An',
  source_kind: 'care.handoff', source_session_id: null, conversation_href: null, created_at: '2026-12-01T00:00:00Z',
  outcome_vi: null, needs_acceptance: false, submitted_at: null, awaiting_acceptance: false, acceptance_degraded: null, no_acceptor: null, source_ref: null,
})

describe('vietnamDayKey', () => {
  test('reads the day in Asia/Ho_Chi_Minh, not in UTC', () => {
    // 17:30 UTC on 4 Dec is 00:30 on 5 Dec in Vietnam.
    expect(vietnamDayKey(new Date('2026-12-04T17:30:00Z'))).toBe('2026-12-05')
    expect(vietnamDayKey(new Date('2026-12-04T16:59:00Z'))).toBe('2026-12-04')
  })
})

describe('addDays', () => {
  test('moves a day key across a month end without a zone', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-12-04', -4)).toBe('2026-11-30')
  })
})

describe('groupAgenda', () => {
  test('overdue first, then today, tomorrow and each later day; done tasks are never shown', () => {
    const sections = groupAgenda([
      task('later', '2026-12-09'),
      task('today', '2026-12-05'),
      task('late-a', '2026-12-02'),
      task('done-late', '2026-12-01', 'done'),
      task('tomorrow', '2026-12-06'),
      task('late-b', '2026-12-03', 'in_progress'),
    ], '2026-12-05')
    expect(sections.map((s) => s.label)).toEqual(['Quá hạn', 'Hôm nay', 'Ngày mai', expect.stringContaining('09/12/2026')])
    expect(sections[0].tasks.map((t) => t.id)).toEqual(['late-a', 'late-b'])
    expect(sections.flatMap((s) => s.tasks.map((t) => t.id))).not.toContain('done-late')
  })

  test('keeps the order the API returned inside a group', () => {
    const sections = groupAgenda([task('b', '2026-12-05'), task('a', '2026-12-05')], '2026-12-05')
    expect(sections[0].tasks.map((t) => t.id)).toEqual(['b', 'a'])
  })

  test('a task due on the Vietnam day is today even when the UTC day is still the day before', () => {
    // 17:30 UTC on 4 Dec: Vietnam is already on 5 Dec, so a task due 4 Dec is overdue and one due 5 Dec is today.
    const today = vietnamDayKey(new Date('2026-12-04T17:30:00Z'))
    const sections = groupAgenda([task('vn-today', '2026-12-05'), task('utc-today', '2026-12-04')], today)
    expect(sections.map((s) => s.label)).toEqual(['Quá hạn', 'Hôm nay'])
    expect(sections[0].tasks.map((t) => t.id)).toEqual(['utc-today'])
    expect(sections[1].tasks.map((t) => t.id)).toEqual(['vn-today'])
  })

  test('no tasks gives no sections', () => {
    expect(groupAgenda([], '2026-12-05')).toEqual([])
  })
})
