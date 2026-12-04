// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { SAMPLE_NOTE_DATA } from './workspace-demo-data'

export type WorkspaceId = 'general' | 'focus'
export type WallpaperChoice = 'canopy' | 'mist'
export type CoreAppId = 'home' | 'files' | 'members' | 'agent' | 'store' | 'notes' | 'route'
export type WorkspaceWindowId = CoreAppId | `app:${string}`

export function isAppWindow(id: WorkspaceWindowId): id is `app:${string}` {
  return id.startsWith('app:')
}

/** Sample windows of the demo. With the demo off they never open, restore or save. */
export const DEMO_WINDOW_IDS: readonly WorkspaceWindowId[] = ['files', 'members', 'agent', 'store']

export function isDemoWindowId(id: WorkspaceWindowId): boolean {
  return DEMO_WINDOW_IDS.includes(id)
}

export type ProposalDecision = 'accept' | 'reject'

export const MIN_WORKSPACE_SCALE = 80
export const MAX_WORKSPACE_SCALE = 100

export const CORE_APP_IDS: readonly Exclude<CoreAppId, 'route'>[] = [
  'home',
  'files',
  'members',
  'agent',
  'store',
  'notes',
]

export const CORE_APP_TITLES: Record<CoreAppId, string> = {
  home: 'Không gian làm việc',
  files: 'Tài liệu',
  members: 'Thành viên',
  agent: 'Xưởng AI',
  store: 'Kho ứng dụng',
  notes: 'Ghi chú nhanh',
  route: 'Không gian nghề',
}

export interface WindowBounds {
  x: number
  y: number
  w: number
  h: number
}

export interface WindowInstance {
  id: WorkspaceWindowId
  href?: string
  title: string
  workspace: WorkspaceId
  rect: WindowBounds
  minimized: boolean
  maximized: boolean
  z: number
}

export interface WorkspaceNoteData {
  title: string
  body: string
}

export interface WorkspacePreferences {
  workspace: WorkspaceId
  wallpaper: WallpaperChoice
  showClock: boolean
  reducedMotion: boolean
  scalePercent: number
  installedDemos: string[]
  decisions: Record<string, ProposalDecision>
  windows: WindowInstance[]
}

export interface StageMetrics {
  stageTop: number
  stageBottom: number
  stageW: number
  stageH: number
}

const NOTES_VERSION = 'v3'
// Key prefixes of the four localStorage entries of this file. The names are kept apart from the stored values on purpose.
const DOCK_KEY_PREFIX = 'opencoop-dock:'
const PREFS_KEY_PREFIX = 'opencoop-ws-v2:'
const SCRATCH_KEY_PREFIX = 'opencoop-notes:'
const memoryPrefs = new Map<string, WorkspacePreferences>()
const memoryNotes = new Map<string, WorkspaceNoteData>()
const memoryDockPins = new Map<string, string[]>()
const DEFAULT_DOCK_PINS = ['home', 'opentea', 'assistant', 'files', 'agent', 'store', 'notes']

export function loadDockPins(namespace: string): string[] {
  const fallback = memoryDockPins.get(namespace) ?? DEFAULT_DOCK_PINS
  try {
    const raw = window.localStorage.getItem(`${DOCK_KEY_PREFIX}${namespace}`)
    if (raw === null) return fallback
    const pins: unknown = JSON.parse(raw)
    return Array.isArray(pins) ? Array.from(new Set(pins.filter((id): id is string => typeof id === 'string'))) : fallback
  } catch {
    return fallback
  }
}

/** An empty namespace (a session without userId) stores nothing: its state lives in the shell for this mount only. */
export function saveDockPins(namespace: string, pins: string[]): void {
  if (!namespace) return
  memoryDockPins.set(namespace, pins)
  try {
    window.localStorage.setItem(`${DOCK_KEY_PREFIX}${namespace}`, JSON.stringify(pins))
  } catch {
    // Keep the current session's pins when browser storage is unavailable.
  }
}

export const EMPTY_NOTE_DATA: WorkspaceNoteData = { title: '', body: '' }

export function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .trim()
}

/** The localStorage key the shell reads and writes for a namespace. Tests seed state through it. */
export function prefsStorageKey(namespace: string): string {
  return `${PREFS_KEY_PREFIX}${namespace}`
}

/** Removes the preferences key of builds before 1.46.0, which kept the display name in the key. It is never read: remove it once. */
export function removeLegacyPrefsKey(role: string, userName: string, htxName?: string): void {
  try {
    window.localStorage.removeItem(prefsStorageKey(`v3:${role}:${htxName?.trim() || 'core'}:${userName}`))
  } catch {
    // Storage unavailable: nothing to remove.
  }
}

/** Height of the Workspace demo band. The system bar and the windows start this much lower while it shows; keep in step with `.demoBand` in WorkspaceShell.module.css. */
export const DEMO_BAND_HEIGHT = 28

export function computeStageMetrics(
  viewportWidth: number,
  viewportHeight: number,
  scalePercent = MIN_WORKSPACE_SCALE,
  bandOffset = 0,
): StageMetrics {
  const scale = scalePercent / 100
  const isWide1600 = viewportWidth >= 1600
  const stageTop = (isWide1600 ? 90 : 76) + bandOffset
  const stageBottom = isWide1600 ? 102 : 96
  const stageW = Math.max(320, viewportWidth / scale)
  const stageH = Math.max(320, viewportHeight / scale - stageTop - stageBottom)
  return { stageTop, stageBottom, stageW, stageH }
}

export function defaultRect(
  id: CoreAppId | 'assistant',
  stageW: number,
  stageH: number,
  stageBottom = 96,
): WindowBounds {
  if (id === 'assistant') {
    // Leave room below the window for the bubble, its gap, and the bottom margin.
    const bottomInset = 30 + 60 + 12 - stageBottom
    const w = Math.min(430, stageW - 24)
    const h = Math.min(680, stageH - 12)
    return { x: stageW - w - 26, y: stageH - h - bottomInset, w, h }
  }

  if (id === 'notes') {
    const w = Math.min(304, Math.max(280, stageW - 40))
    const h = Math.min(440, Math.max(280, stageH - 150))
    const x = Math.max(12, stageW - 344)
    return { x, y: 135, w, h }
  }

  if (id === 'home') {
    const isWide = stageW >= 1200
    const x = isWide ? 42 : 24
    const y = isWide ? 107 : 98
    const w = isWide ? Math.min(Math.max(480, stageW - 425), 1050) : Math.min(900, Math.max(340, stageW - 48))
    const h = Math.max(280, stageH - (isWide ? 116 : 105))
    return { x, y, w, h }
  }

  if (id === 'route') {
    const w = Math.min(980, Math.max(480, stageW - 48))
    const h = Math.min(640, Math.max(340, stageH - 32))
    return { x: Math.max(16, Math.round((stageW - w) / 2)), y: Math.max(16, Math.round((stageH - h) / 2)), w, h }
  }

  const isWide = stageW >= 1200
  const x = isWide ? 42 : 24
  const y = isWide ? 107 : 98
  const w = isWide ? Math.min(Math.max(480, stageW - 425), 1050) : Math.min(900, Math.max(340, stageW - 48))
  const h = Math.max(280, stageH - (isWide ? 116 : 105))
  return { x, y, w, h }
}

export function constrainRect(rect: WindowBounds, stageW: number, stageH: number): WindowBounds {
  const minW = Math.min(310, Math.max(260, stageW - 30))
  const minH = 250
  const maxW = Math.max(minW, stageW - 24)
  const maxH = Math.max(minH, stageH - 12)
  const w = Math.min(Math.max(minW, rect.w), maxW)
  const h = Math.min(Math.max(minH, rect.h), maxH)
  const x = Math.min(Math.max(12, rect.x), Math.max(12, stageW - w - 12))
  const y = Math.min(Math.max(0, rect.y), Math.max(0, stageH - h))
  return { x, y, w, h }
}

export function createDefaultWindows(stageW = 1280, stageH = 652, subRouteTitle?: string): WindowInstance[] {
  const base: WindowInstance[] = [
    {
      id: 'notes',
      title: CORE_APP_TITLES.notes,
      workspace: 'general',
      rect: defaultRect('notes', stageW, stageH),
      minimized: false,
      maximized: false,
      z: 10,
    },
    {
      id: 'home',
      title: CORE_APP_TITLES.home,
      workspace: 'general',
      rect: defaultRect('home', stageW, stageH),
      minimized: false,
      maximized: false,
      z: 12,
    },
  ]

  if (subRouteTitle) {
    base.push({
      id: 'route',
      title: subRouteTitle,
      workspace: 'general',
      rect: defaultRect('route', stageW, stageH),
      minimized: false,
      maximized: false,
      z: 14,
    })
  }

  return base
}

export function defaultWorkspacePreferences(stageW = 1280, stageH = 652, subRouteTitle?: string): WorkspacePreferences {
  return {
    workspace: 'general',
    wallpaper: 'canopy',
    showClock: true,
    reducedMotion: false,
    scalePercent: MIN_WORKSPACE_SCALE,
    installedDemos: [],
    decisions: {},
    windows: createDefaultWindows(stageW, stageH, subRouteTitle),
  }
}

export function isStorageWritable(): boolean {
  try {
    const probeKey = '__opencoop_storage_probe__'
    window.localStorage.setItem(probeKey, '1')
    window.localStorage.removeItem(probeKey)
    return true
  } catch {
    return false
  }
}

function isValidCoreAppId(value: unknown): value is CoreAppId {
  return (
    value === 'home' ||
    value === 'files' ||
    value === 'members' ||
    value === 'agent' ||
    value === 'store' ||
    value === 'notes' ||
    value === 'route'
  )
}

function sanitizeWindows(rawWindows: unknown, stageW: number, stageH: number, demo: boolean): WindowInstance[] | null {
  if (!Array.isArray(rawWindows)) return null
  const seen = new Set<CoreAppId>()
  const result: WindowInstance[] = []

  for (const item of rawWindows) {
    if (!item || typeof item !== 'object') continue
    const w = item as Partial<WindowInstance>
    if (!isValidCoreAppId(w.id) || seen.has(w.id) || (!demo && isDemoWindowId(w.id))) continue
    seen.add(w.id)
    const fallbackRect = defaultRect(w.id, stageW, stageH)
    const candidateRect =
      w.rect &&
      typeof w.rect.x === 'number' &&
      typeof w.rect.y === 'number' &&
      typeof w.rect.w === 'number' &&
      typeof w.rect.h === 'number'
        ? constrainRect(w.rect, stageW, stageH)
        : fallbackRect

    result.push({
      id: w.id,
      title: typeof w.title === 'string' && w.title.trim() ? w.title : CORE_APP_TITLES[w.id],
      workspace: w.workspace === 'focus' ? 'focus' : 'general',
      rect: candidateRect,
      minimized: Boolean(w.minimized),
      maximized: Boolean(w.maximized),
      z: typeof w.z === 'number' && Number.isFinite(w.z) ? w.z : 10 + result.length,
    })
  }

  return result
}

/** The demo flag decides what may be kept: sample windows and demo fields are dropped with the demo off, and app windows never are. */
function withDemoPolicy(prefs: WorkspacePreferences, demo: boolean): WorkspacePreferences {
  return {
    ...prefs,
    windows: prefs.windows.filter(window => !isAppWindow(window.id) && (demo || !isDemoWindowId(window.id))),
    installedDemos: demo ? prefs.installedDemos : [],
    decisions: demo ? prefs.decisions : {},
  }
}

export function loadWorkspacePreferences(
  namespace: string,
  viewportWidth: number,
  viewportHeight: number,
  bandOffset = 0,
  demo = false,
): WorkspacePreferences {
  // Keep saved window bounds that fit at a smaller scale. Rendering clamps them at the current scale.
  const { stageW, stageH } = computeStageMetrics(viewportWidth, viewportHeight, MIN_WORKSPACE_SCALE, bandOffset)
  const remembered = memoryPrefs.get(namespace)
  const fallback = remembered ? withDemoPolicy(remembered, demo) : defaultWorkspacePreferences(stageW, stageH)
  try {
    const raw = window.localStorage.getItem(prefsStorageKey(namespace))
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<WorkspacePreferences>
    const base = defaultWorkspacePreferences(stageW, stageH)
    const windows = sanitizeWindows(parsed.windows, stageW, stageH, demo)
    const scale = parsed.scalePercent
    const scalePercent = typeof scale === 'number' && Number.isInteger(scale) &&
      scale >= MIN_WORKSPACE_SCALE && scale <= MAX_WORKSPACE_SCALE ? scale : base.scalePercent

    const decisions: Record<string, ProposalDecision> = {}
    if (parsed.decisions && typeof parsed.decisions === 'object') {
      for (const [k, v] of Object.entries(parsed.decisions)) {
        if (v === 'accept' || v === 'reject') decisions[k] = v
      }
    }

    const installedDemos = Array.isArray(parsed.installedDemos)
      ? parsed.installedDemos.filter((id): id is string => typeof id === 'string')
      : []

    return withDemoPolicy({
      workspace: parsed.workspace === 'focus' ? 'focus' : 'general',
      wallpaper: parsed.wallpaper === 'mist' ? 'mist' : 'canopy',
      showClock: typeof parsed.showClock === 'boolean' ? parsed.showClock : base.showClock,
      reducedMotion: typeof parsed.reducedMotion === 'boolean' ? parsed.reducedMotion : base.reducedMotion,
      scalePercent,
      installedDemos,
      decisions,
      windows: windows ?? base.windows,
    }, demo)
  } catch {
    return fallback
  }
}

/** Sign-out: removes only the demo fields of this account's stored preferences. Layout and personal notes stay. */
export function clearWorkspaceDemoData(namespace: string): void {
  if (!namespace) return
  const remembered = memoryPrefs.get(namespace)
  if (remembered) memoryPrefs.set(namespace, { ...remembered, installedDemos: [], decisions: {} })
  try {
    const key = prefsStorageKey(namespace)
    const raw = window.localStorage.getItem(key)
    if (!raw) return
    const stored = JSON.parse(raw) as Record<string, unknown>
    delete stored.installedDemos
    delete stored.decisions
    delete stored.readAll
    window.localStorage.setItem(key, JSON.stringify(stored))
  } catch {
    // Storage unavailable: nothing was stored to clear.
  }
}

export function saveWorkspacePreferences(namespace: string, prefs: WorkspacePreferences, demo = false): void {
  if (!namespace) return
  // With the demo off, sample fields and sample windows are neither kept in memory nor written.
  const kept = withDemoPolicy(prefs, demo)
  memoryPrefs.set(namespace, kept)
  const stored: Partial<WorkspacePreferences> = { ...kept }
  if (!demo) {
    delete stored.installedDemos
    delete stored.decisions
  }
  try {
    window.localStorage.setItem(prefsStorageKey(namespace), JSON.stringify(stored))
  } catch {
    // Storage unavailable: keep state in memory for this session.
  }
}

export function loadLocalNote(namespace: string, demo = false): { note: WorkspaceNoteData; persistent: boolean } {
  const inMemory = memoryNotes.get(namespace)
  const fallback = demo ? SAMPLE_NOTE_DATA : EMPTY_NOTE_DATA
  try {
    const raw = window.localStorage.getItem(`${SCRATCH_KEY_PREFIX}${NOTES_VERSION}:${namespace}`)
    if (typeof raw === 'string') {
      const parsed = JSON.parse(raw) as Partial<WorkspaceNoteData>
      if (typeof parsed.title === 'string' || typeof parsed.body === 'string') {
        return {
          note: {
            title: typeof parsed.title === 'string' ? parsed.title : fallback.title,
            body: typeof parsed.body === 'string' ? parsed.body : fallback.body,
          },
          persistent: isStorageWritable(),
        }
      }
    }
    return {
      note: inMemory ?? fallback,
      persistent: isStorageWritable(),
    }
  } catch {
    return {
      note: inMemory ?? fallback,
      persistent: false,
    }
  }
}

export function saveLocalNote(namespace: string, note: WorkspaceNoteData): boolean {
  if (!namespace) return false
  memoryNotes.set(namespace, note)
  try {
    const slot = `${SCRATCH_KEY_PREFIX}${NOTES_VERSION}:${namespace}`
    const payload = JSON.stringify(note)
    window.localStorage.setItem(slot, payload)
    return true
  } catch {
    return false
  }
}

export function formatVietnamTime(now: Date): string {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now)
}

export function formatVietnamShortDate(now: Date): string {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    weekday: 'long',
    day: '2-digit',
    month: 'long',
  }).format(now)
}

export function formatVietnamDate(now: Date): string {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(now)
}
