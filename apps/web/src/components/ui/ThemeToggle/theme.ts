// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Plain module (no 'use client') so the server layout can inline themeInitScript.
export const THEME_STORAGE_KEY = 'opentea-theme'

export type ThemeChoice = 'light' | 'dark' | 'system'

// Runs before first paint. With 'system', nothing or unreadable storage, data-theme stays unset and the media query applies.
export const themeInitScript = `try{var t=localStorage.getItem('${THEME_STORAGE_KEY}');if(t==='light'||t==='dark')document.documentElement.setAttribute('data-theme',t)}catch(e){}`

export function readStoredTheme(): ThemeChoice {
  try {
    const value = localStorage.getItem(THEME_STORAGE_KEY)
    return value === 'light' || value === 'dark' ? value : 'system'
  } catch {
    return 'system'
  }
}

export const PALETTE_STORAGE_KEY = 'opencoop-palette'

export type PaletteChoice = 'graphite' | 'emerald'

export const DEFAULT_PALETTE: PaletteChoice = 'graphite'

// Runs before first paint. Defaults to Graphite unless Emerald is explicitly stored.
export const paletteInitScript = `try{var p=localStorage.getItem('${PALETTE_STORAGE_KEY}');document.documentElement.setAttribute('data-palette',p==='emerald'?'emerald':'graphite')}catch(e){document.documentElement.setAttribute('data-palette','graphite')}`

export function readStoredPalette(): PaletteChoice {
  try {
    const value = localStorage.getItem(PALETTE_STORAGE_KEY)
    return value === 'emerald' ? 'emerald' : DEFAULT_PALETTE
  } catch {
    return DEFAULT_PALETTE
  }
}

export function applyPalette(choice: PaletteChoice): void {
  document.documentElement.setAttribute('data-palette', choice)
  try {
    localStorage.setItem(PALETTE_STORAGE_KEY, choice)
  } catch {
    // Storage blocked: the choice still applies to this page.
  }
}

export function applyTheme(choice: ThemeChoice): void {
  const root = document.documentElement
  if (choice === 'system') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', choice)
  try {
    localStorage.setItem(THEME_STORAGE_KEY, choice)
  } catch {
    // Storage blocked: the choice still applies to this page.
  }
}
