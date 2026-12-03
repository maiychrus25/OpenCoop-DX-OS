// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { signIn } from 'next-auth/react'

/** Mirrors MONEY_REAUTH_MAX_AGE_SECONDS in lib/api/recent-auth.ts; that module is server-only, so a Jest test keeps the two equal. */
export const REAUTH_WINDOW_MINUTES = 15

const DRAFT_PREFIX = 'opentea.money-reauth.'
const DRAFT_MAX_AGE_MS = 10 * 60 * 1000

interface StoredDraft { at: number; user: string; fields: object }

/** A tab-scoped storage key for one form: the parts are the form, the entity and the signed-in user. */
export function draftKey(...parts: string[]): string {
  return DRAFT_PREFIX + parts.join('.')
}

function storedKeys(): string[] {
  try {
    return Object.keys(sessionStorage).filter(key => key.startsWith(DRAFT_PREFIX))
  } catch {
    return []
  }
}

/** The stored draft, or null when it is missing or does not parse. */
function parseDraft(key: string): StoredDraft | null {
  let raw: string | null
  try {
    raw = sessionStorage.getItem(key)
  } catch {
    return null
  }
  if (raw === null) return null
  try {
    const draft = JSON.parse(raw)
    if (typeof draft?.at === 'number' && typeof draft.user === 'string' && draft.fields && typeof draft.fields === 'object') return draft
  } catch {
    // unreadable: reported as null
  }
  return null
}

function isLive(draft: StoredDraft, userId: string): boolean {
  return draft.user === userId && Date.now() - draft.at < DRAFT_MAX_AGE_MS
}

/** Keeps the fields, with their owner, across the sign-in redirect, in this tab only. Storage that refuses the write loses the draft, not the page. */
export function saveDraft(key: string, userId: string, fields: object): void {
  try {
    sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), user: userId, fields } satisfies StoredDraft))
  } catch {
    // storage unavailable: the fields are not kept across the redirect
  }
}

export function discardDraft(key: string): void {
  try {
    sessionStorage.removeItem(key)
  } catch {
    // nothing to remove
  }
}

/** The fields of this key's draft when it belongs to the user and is younger than 10 minutes. Any other draft under the key is deleted and reported as null. A fresh one is kept: discard it once applied. */
export function readDraft<T extends object>(key: string, userId: string): T | null {
  const draft = parseDraft(key)
  if (!draft || !isLive(draft, userId)) {
    discardDraft(key)
    return null
  }
  return draft.fields as T
}

/** Deletes every money draft of this tab that is stale, unreadable or owned by another user. Run when a money form mounts. */
export function sweepDrafts(userId: string): void {
  for (const key of storedKeys()) {
    const draft = parseDraft(key)
    if (!draft || !isLive(draft, userId)) discardDraft(key)
  }
}

/** Deletes all money re-auth drafts in this tab synchronously on explicit sign-out. */
export function clearAllMoneyDrafts(): void {
  for (const key of storedKeys()) discardDraft(key)
}

/** Saves the draft, then sends the person to Keycloak to sign in again (`max_age=0`, `prompt=login`: a new login sets a new `auth_time`). The callback is this page. */
export async function signInAgain(key: string, userId: string, fields: object): Promise<void> {
  saveDraft(key, userId, fields)
  const { pathname, search, hash } = window.location
  await signIn('keycloak', { callbackUrl: `${pathname}${search}${hash}` }, { prompt: 'login', max_age: '0' })
}

/** The answer that asks for a fresh sign-in before a money action. */
export function isReauthRequired(status: number, body: unknown): boolean {
  const error = typeof body === 'object' && body !== null && 'error' in body ? (body as { error: unknown }).error : undefined
  return status === 401 && typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'REAUTH_REQUIRED'
}
