// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { signIn } from 'next-auth/react'
import {
  REAUTH_WINDOW_MINUTES,
  discardDraft,
  draftKey,
  isReauthRequired,
  readDraft,
  saveDraft,
  signInAgain,
  clearAllMoneyDrafts,
  sweepDrafts,
} from '@/components/features/ledger/reauth-draft'
import { MONEY_REAUTH_MAX_AGE_SECONDS } from '@/lib/api/recent-auth'

// recent-auth imports the server-side Auth.js config; only its constant is read here.
jest.mock('@/auth', () => ({ auth: jest.fn() }))

const KEY = draftKey('bank', 'user-a')
const FIELDS = { bin: '970436', account: '1234567' }
const stored = (at: number, user: string) => JSON.stringify({ at, user, fields: FIELDS })

beforeEach(() => {
  sessionStorage.clear()
  jest.useRealTimers()
  jest.clearAllMocks()
})

test('the copy window equals the server window (the client cannot import recent-auth)', () => {
  expect(REAUTH_WINDOW_MINUTES * 60).toBe(MONEY_REAUTH_MAX_AGE_SECONDS)
})

test('a fresh draft of the same user is read back and stays until it is discarded', () => {
  saveDraft(KEY, 'user-a', FIELDS)
  expect(readDraft(KEY, 'user-a')).toEqual(FIELDS)
  expect(readDraft(KEY, 'user-a')).toEqual(FIELDS)
  discardDraft(KEY)
  expect(readDraft(KEY, 'user-a')).toBeNull()
})

test('a draft older than 10 minutes is ignored and deleted', () => {
  jest.useFakeTimers({ now: new Date('2026-12-03T10:00:00Z') })
  saveDraft(KEY, 'user-a', FIELDS)
  jest.setSystemTime(new Date('2026-12-03T10:10:01Z'))
  expect(readDraft(KEY, 'user-a')).toBeNull()
  expect(sessionStorage.getItem(KEY)).toBeNull()
})

test('a draft that does not parse is deleted silently', () => {
  sessionStorage.setItem(KEY, '{not json')
  expect(readDraft(KEY, 'user-a')).toBeNull()
  expect(sessionStorage.getItem(KEY)).toBeNull()
})

test('a draft of another user is never read and is deleted', () => {
  sessionStorage.setItem(KEY, stored(Date.now(), 'user-b'))
  expect(readDraft(KEY, 'user-a')).toBeNull()
  expect(sessionStorage.getItem(KEY)).toBeNull()
})

test('the sweep deletes stale, unreadable and foreign drafts of every form and keeps the own fresh one', () => {
  const fresh = draftKey('close', 'user-a', 'p1')
  sessionStorage.setItem(fresh, stored(Date.now(), 'user-a'))
  sessionStorage.setItem(draftKey('payout', 'user-a', 'p1'), stored(Date.now() - 11 * 60 * 1000, 'user-a'))
  sessionStorage.setItem(draftKey('bank', 'user-a'), '{broken')
  sessionStorage.setItem(draftKey('payout', 'user-b', 'p1'), stored(Date.now(), 'user-b'))
  sessionStorage.setItem('unrelated.key', 'keep me')
  sweepDrafts('user-a')
  expect(sessionStorage.getItem(fresh)).not.toBeNull()
  expect(Object.keys(sessionStorage).filter(key => key.startsWith('opentea.money-reauth.'))).toEqual([fresh])
  expect(sessionStorage.getItem('unrelated.key')).toBe('keep me')
})

test('signInAgain saves the draft with its owner, then asks Keycloak for a fresh login and returns to this path', async () => {
  window.history.replaceState({}, '', '/accountant/inputs?tab=bank#bank')
  await signInAgain(KEY, 'user-a', FIELDS)
  expect(readDraft(KEY, 'user-a')).toEqual(FIELDS)
  expect(signIn).toHaveBeenCalledWith(
    'keycloak',
    { callbackUrl: '/accountant/inputs?tab=bank#bank' },
    { prompt: 'login', max_age: '0' },
  )
})

test('only a 401 with REAUTH_REQUIRED asks for a fresh login', () => {
  expect(isReauthRequired(401, { error: { code: 'REAUTH_REQUIRED' } })).toBe(true)
  expect(isReauthRequired(401, { error: { code: 'UNAUTHORIZED' } })).toBe(false)
  expect(isReauthRequired(422, { error: { code: 'REAUTH_REQUIRED' } })).toBe(false)
  expect(isReauthRequired(500, null)).toBe(false)
  expect(isReauthRequired(401, 'not an object')).toBe(false)
})

test('clearAllMoneyDrafts removes every money reauth draft on sign-out and keeps unrelated keys', () => {
  saveDraft(KEY, 'user-a', FIELDS)
  saveDraft(draftKey('close', 'user-a', 'p1'), 'user-a', { period: 'p1' })
  sessionStorage.setItem('opentea.notes.user-a', 'personal note')
  clearAllMoneyDrafts()
  expect(Object.keys(sessionStorage).filter(key => key.startsWith('opentea.money-reauth.'))).toEqual([])
  expect(sessionStorage.getItem('opentea.notes.user-a')).toBe('personal note')
})
