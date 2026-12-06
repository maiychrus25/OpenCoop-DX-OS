// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import {
  defaultWorkspacePreferences,
  loadWorkspacePreferences,
  removeLegacyPrefsKey,
  saveLocalNote,
  saveWorkspacePreferences,
} from '@/components/layout/WorkspaceShell/workspace-prefs'

// Storage rules of the Workspace preferences, called directly: the demo flag decides what is kept, and an empty namespace stores nothing.

beforeEach(() => localStorage.clear())

describe('Workspace preferences demo policy', () => {
  it('a sample window remembered with the demo on is not restored from memory with the demo off', () => {
    const namespace = 'account:["policy-memory","TC","manager"]'
    const prefs = defaultWorkspacePreferences(1280, 652)
    prefs.windows.push({
      id: 'members', title: 'Thành viên', workspace: 'general', rect: { x: 40, y: 110, w: 400, h: 300 },
      minimized: false, maximized: false, z: 20,
    })
    saveWorkspacePreferences(namespace, prefs, true)
    localStorage.clear()

    const loaded = loadWorkspacePreferences(namespace, 1280, 800, 0, false)
    expect(loaded.windows.map((window) => window.id)).not.toContain('members')
  })

  it('stored demo fields are not read with the demo off', () => {
    const namespace = 'account:["policy-read","TC","manager"]'
    localStorage.setItem(`opencoop-ws-v2:${namespace}`, JSON.stringify({
      installedDemos: ['store-tom'], decisions: { p1: 'accept' }, windows: [],
    }))

    const loaded = loadWorkspacePreferences(namespace, 1280, 800, 0, false)
    expect(loaded.installedDemos).toEqual([])
    expect(loaded.decisions).toEqual({})
  })

  it('an empty namespace reads defaults and stores nothing', () => {
    saveWorkspacePreferences('', defaultWorkspacePreferences(1280, 652), true)
    expect(loadWorkspacePreferences('', 1280, 800).windows.length).toBeGreaterThan(0)
    expect(saveLocalNote('', { title: 'Tiêu đề', body: 'Nội dung' })).toBe(false)
    expect(Object.keys(localStorage)).toEqual([])
  })

  it('removeLegacyPrefsKey removes the display-name key of builds before 1.46.0, with or without a cooperative', () => {
    localStorage.setItem('opencoop-ws-v2:v3:manager:HTX Mẫu:Trùng Tên', '{}')
    localStorage.setItem('opencoop-ws-v2:v3:officer:core:An', '{}')

    removeLegacyPrefsKey('manager', 'Trùng Tên', 'HTX Mẫu')
    removeLegacyPrefsKey('officer', 'An')

    expect(Object.keys(localStorage)).toEqual([])
  })
})
