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
} from '@/components/features/ledger/reauth-draft'
import { MONEY_REAUTH_MAX_AGE_SECONDS } from '@/lib/api/recent-auth'

// recent-auth imports the server-side Auth.js config; only its constant is read here.
jest.mock('@/auth', () => ({ auth: jest.fn() }))

const KEY = draftKey('bank', 'user-a')

beforeEach(() => {
  sessionStorage.clear()
  jest.useRealTimers()
  jest.clearAllMocks()
})

test('the copy window equals the server window (the client cannot import recent-auth)', () => {
  expect(REAUTH_WINDOW_MINUTES * 60).toBe(MONEY_REAUTH_MAX_AGE_SECONDS)
})

test('a fresh draft is read back and stays until it is discarded', () => {
  saveDraft(KEY, { bin: '970436', account: '1234567' })
  expect(readDraft(KEY)).toEqual({ bin: '970436', account: '1234567' })
  expect(readDraft(KEY)).toEqual({ bin: '970436', account: '1234567' })
  discardDraft(KEY)
  expect(readDraft(KEY)).toBeNull()
})

test('a draft older than 10 minutes is ignored and deleted', () => {
  jest.useFakeTimers({ now: new Date('2026-12-03T10:00:00Z') })
  saveDraft(KEY, { bin: '970436' })
  jest.setSystemTime(new Date('2026-12-03T10:10:01Z'))
  expect(readDraft(KEY)).toBeNull()
  expect(sessionStorage.getItem(KEY)).toBeNull()
})

test('a draft that does not parse is deleted silently', () => {
  sessionStorage.setItem(KEY, '{not json')
  expect(readDraft(KEY)).toBeNull()
  expect(sessionStorage.getItem(KEY)).toBeNull()
})

test('a draft of another user has another key and is never read', () => {
  saveDraft(draftKey('bank', 'user-b'), { bin: '970436' })
  expect(readDraft(KEY)).toBeNull()
})

test('signInAgain saves the draft, then asks Keycloak for a fresh login and returns to this path', async () => {
  window.history.replaceState({}, '', '/accountant/inputs?tab=bank#bank')
  await signInAgain(KEY, { bin: '970436' })
  expect(readDraft(KEY)).toEqual({ bin: '970436' })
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
  expect(isReauthRequired(500, {})).toBe(false)
})
