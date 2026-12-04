// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { StaffTaskItem } from '@/components/features/staff-tasks/types'

const VN_ZONE = 'Asia/Ho_Chi_Minh'

const dayKeyFormat = new Intl.DateTimeFormat('en-CA', { timeZone: VN_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })
const dayLabelFormat = new Intl.DateTimeFormat('vi-VN', { timeZone: VN_ZONE, weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' })

/** The Vietnam calendar day of an instant as `YYYY-MM-DD`, whatever zone the browser runs in. */
export function vietnamDayKey(now: Date): string {
  return dayKeyFormat.format(now)
}

/** Moves a `YYYY-MM-DD` day by whole days; plain calendar arithmetic, no zone involved. */
export function addDays(dayKey: string, days: number): string {
  const [year, month, day] = dayKey.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
}

/** `Thứ Bảy, 05/12/2026` for a `YYYY-MM-DD` day. */
function dayLabel(dayKey: string): string {
  return dayLabelFormat.format(new Date(`${dayKey}T12:00:00+07:00`))
}

export interface AgendaSection {
  id: string
  label: string
  tasks: StaffTaskItem[]
}

/**
 * Groups the open tasks by due day: overdue first, then today, tomorrow and each later day. Done tasks are dropped, and each group
 * keeps the order the API returned.
 */
export function groupAgenda(tasks: StaffTaskItem[], today: string): AgendaSection[] {
  const open = tasks.filter((task) => task.status !== 'done')
  const overdue = open.filter((task) => task.due_date < today)
  const byDay = new Map<string, StaffTaskItem[]>()
  for (const task of open) {
    if (task.due_date < today) continue
    byDay.set(task.due_date, [...(byDay.get(task.due_date) ?? []), task])
  }
  const tomorrow = addDays(today, 1)
  const sections: AgendaSection[] = []
  if (overdue.length > 0) sections.push({ id: 'overdue', label: 'Quá hạn', tasks: overdue })
  for (const day of Array.from(byDay.keys()).sort()) {
    const label = day === today ? 'Hôm nay' : day === tomorrow ? 'Ngày mai' : dayLabel(day)
    sections.push({ id: day, label, tasks: byDay.get(day) ?? [] })
  }
  return sections
}
