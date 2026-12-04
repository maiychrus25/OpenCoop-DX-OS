/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { UnprocessableError, ValidationError } from '@/domain/errors'
import { assertStateChangeAllowed, isQuickNoteRole, normalizeContent, normalizeTags, parseClientState } from '@/domain/notes/quick-note-rules'

describe('normalizeContent', () => {
  it('trims and keeps 1 to 1000 characters', () => {
    expect(normalizeContent('  gọi khách  ')).toBe('gọi khách')
    expect(normalizeContent('a'.repeat(1000))).toHaveLength(1000)
  })
  it.each(['', '   ', 'a'.repeat(1001)])('refuses %#', (text) => {
    expect(() => normalizeContent(text)).toThrow(ValidationError)
  })
  it('counts the trimmed text, so padding does not push a 1000 character note over', () => {
    expect(normalizeContent(` ${'a'.repeat(1000)} `)).toHaveLength(1000)
  })
})

describe('characters are code points, as char_length counts them', () => {
  const emoji = '\u{1F375}'
  it('accepts 1000 emoji as content and refuses 1001', () => {
    expect(Array.from(normalizeContent(emoji.repeat(1000)))).toHaveLength(1000)
    expect(() => normalizeContent(emoji.repeat(1001))).toThrow(ValidationError)
  })
  it('accepts a tag of 32 non-BMP characters and refuses 33', () => {
    expect(normalizeTags([emoji.repeat(32)])).toHaveLength(1)
    expect(() => normalizeTags([emoji.repeat(33)])).toThrow(ValidationError)
  })
})

describe('normalizeTags', () => {
  it('trims, allows none and allows 5 of 32 characters', () => {
    expect(normalizeTags([])).toEqual([])
    expect(normalizeTags([' tiền '])).toEqual(['tiền'])
    expect(normalizeTags(Array(5).fill('b'.repeat(32)))).toHaveLength(5)
  })
  it('refuses 6 tags, an empty tag and a 33 character tag', () => {
    expect(() => normalizeTags(Array(6).fill('x'))).toThrow(ValidationError)
    expect(() => normalizeTags(['  '])).toThrow(ValidationError)
    expect(() => normalizeTags(['b'.repeat(33)])).toThrow(ValidationError)
  })
})

describe('states', () => {
  it.each(['inbox', 'triaged', 'waiting', 'archived'])('lets a client set %s', (state) => {
    expect(parseClientState(state)).toBe(state)
  })
  it('refuses converted with 422 and an unknown state with a validation error', () => {
    expect(() => parseClientState('converted')).toThrow(UnprocessableError)
    expect(() => parseClientState('done')).toThrow(ValidationError)
  })
  it('does not move a converted note, and moves any other', () => {
    expect(() => assertStateChangeAllowed('converted')).toThrow(UnprocessableError)
    for (const state of ['inbox', 'triaged', 'waiting', 'archived'] as const) expect(() => assertStateChangeAllowed(state)).not.toThrow()
  })
})

describe('roles', () => {
  it('admit manager, officer and accountant only', () => {
    expect(['manager', 'officer', 'accountant'].every(isQuickNoteRole)).toBe(true)
    expect(isQuickNoteRole('farmer')).toBe(false)
  })
})
