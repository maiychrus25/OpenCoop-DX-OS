// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { vnDayOf } from '@/domain/shared/local-day'

/** WP06-02: a quick note becomes the owner's own staff task. The names every layer shares. */
export const NOTE_TASK_SOURCE_KIND = 'workspace.note'
/** Must, should, could, won't (MoSCoW): the only priorities a task carries. */
export const TASK_PRIORITIES = ['must', 'should', 'could', 'wont'] as const
export type TaskPriority = (typeof TASK_PRIORITIES)[number]

/** `staff_tasks.source_id` of a task made from a note; with the source kind it is unique per cooperative. */
export const noteSourceId = (noteId: string): string => `note:${noteId}`

/** Whether a `YYYY-MM-DD` day is before today in Vietnam (a task is due today or later). */
export const isBeforeVnToday = (day: string, now: Date): boolean => day < vnDayOf(now)
