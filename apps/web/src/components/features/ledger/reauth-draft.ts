// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { signIn } from 'next-auth/react'

/** Mirrors MONEY_REAUTH_MAX_AGE_SECONDS in lib/api/recent-auth.ts; that module is server-only, so a Jest test keeps the two equal. */
export const REAUTH_WINDOW_MINUTES = 15

const DRAFT_PREFIX = 'opentea.money-reauth.'
const DRAFT_MAX_AGE_MS = 10 * 60 * 1000

/** A tab-scoped storage key for one form: the parts are the form, the entity and the signed-in user. */
export function draftKey(...parts: string[]): string {
  return DRAFT_PREFIX + parts.join('.')
}

/** Keeps the fields across the sign-in redirect, in this tab only. Storage that refuses the write loses the draft, not the page. */
export function saveDraft(key: string, fields: object): void {
  try {
    sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), fields }))
  } catch {
    // storage unavailable: the fields are not kept across the redirect
  }
}

/** The fields of a draft younger than 10 minutes. A stale or unreadable draft is deleted and reported as null. A fresh one is kept: discard it once applied. */
export function readDraft<T extends object>(key: string): T | null {
  let raw: string | null
  try {
    raw = sessionStorage.getItem(key)
  } catch {
    return null
  }
  if (raw === null) return null
  try {
    const draft = JSON.parse(raw)
    if (typeof draft?.at === 'number' && Date.now() - draft.at < DRAFT_MAX_AGE_MS && draft.fields && typeof draft.fields === 'object') {
      return draft.fields as T
    }
  } catch {
    // unreadable: dropped below
  }
  discardDraft(key)
  return null
}

export function discardDraft(key: string): void {
  try {
    sessionStorage.removeItem(key)
  } catch {
    // nothing to remove
  }
}

/** Saves the draft, then sends the person to Keycloak to sign in again (`max_age=0`, `prompt=login`: a new login sets a new `auth_time`). The callback is this page. */
export async function signInAgain(key: string, fields: object): Promise<void> {
  saveDraft(key, fields)
  const { pathname, search, hash } = window.location
  await signIn('keycloak', { callbackUrl: `${pathname}${search}${hash}` }, { prompt: 'login', max_age: '0' })
}

/** The answer that asks for a fresh sign-in before a money action. */
export function isReauthRequired(status: number, json: any): boolean {
  return status === 401 && json?.error?.code === 'REAUTH_REQUIRED'
}
