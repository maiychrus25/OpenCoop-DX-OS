// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { UnprocessableError, ValidationError } from '@/domain/errors'

/** Personal quick notes (WP06-02): the rules only. The repository holds the SQL; the same limits are CHECKs in platform.user_quick_notes. */
export const QUICK_NOTE_ROLES = ['manager', 'officer', 'accountant'] as const
export type QuickNoteRole = (typeof QUICK_NOTE_ROLES)[number]

export const CONTENT_MAX = 1000
export const TAGS_MAX = 5
export const TAG_MAX = 32
export const PAGE_SIZE_DEFAULT = 50
export const PAGE_SIZE_MAX = 100

export const TRIAGE_STATES = ['inbox', 'triaged', 'waiting', 'converted', 'archived'] as const
export type TriageState = (typeof TRIAGE_STATES)[number]
/** What a client may set. `converted` belongs to the later note-to-task slice. */
export const CLIENT_STATES = ['inbox', 'triaged', 'waiting', 'archived'] as const
export type ClientState = (typeof CLIENT_STATES)[number]

export function isQuickNoteRole(role: string): role is QuickNoteRole {
  return (QUICK_NOTE_ROLES as readonly string[]).includes(role)
}

export function isTriageState(value: unknown): value is TriageState {
  return typeof value === 'string' && (TRIAGE_STATES as readonly string[]).includes(value)
}

/** Characters as Postgres char_length counts them (code points), not UTF-16 units: an emoji is one. */
const chars = (text: string): number => Array.from(text).length

/** The trimmed text, 1 to CONTENT_MAX characters. */
export function normalizeContent(raw: string): string {
  const text = raw.trim()
  if (chars(text) < 1 || chars(text) > CONTENT_MAX) throw new ValidationError(`Ghi chú phải có từ 1 đến ${CONTENT_MAX} ký tự.`)
  return text
}

/** Trimmed tags: at most TAGS_MAX, each 1 to TAG_MAX characters. */
export function normalizeTags(raw: string[]): string[] {
  const tags = raw.map((tag) => tag.trim())
  if (tags.length > TAGS_MAX) throw new ValidationError(`Tối đa ${TAGS_MAX} nhãn.`)
  if (tags.some((tag) => chars(tag) < 1 || chars(tag) > TAG_MAX)) throw new ValidationError(`Mỗi nhãn phải có từ 1 đến ${TAG_MAX} ký tự.`)
  return tags
}

/** A state a client asks for: `converted` is refused (422), an unknown value is a validation error (400). */
export function parseClientState(value: string): ClientState {
  if (value === 'converted') throw new UnprocessableError('NOTE_STATE_NOT_SETTABLE', 'Trạng thái "converted" do hệ thống đặt, không đặt qua API này.')
  if (!(CLIENT_STATES as readonly string[]).includes(value)) throw new ValidationError('Trạng thái ghi chú không hợp lệ.')
  return value as ClientState
}

/** A converted note keeps its state: the client cannot move it (or archive it) once a task came from it. */
export function assertStateChangeAllowed(current: TriageState): void {
  if (current === 'converted') throw new UnprocessableError('NOTE_CONVERTED', 'Ghi chú đã chuyển thành việc, không đổi trạng thái được.')
}
