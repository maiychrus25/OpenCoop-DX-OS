// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { NavItem } from '../Sidebar/Sidebar'
import { CORE_WORKSPACE_APPS, type ToneName } from './WorkspaceApps'
import type { WorkspaceIconName } from './WorkspaceIcons'
import type { CoreAppId } from './workspace-prefs'

export interface WorkspaceCatalogApp {
  id: string
  title: string
  short: string
  category: string
  tone: ToneName
  icon: WorkspaceIconName
  routes: NavItem[]
  launchHref?: string
  windowId?: CoreAppId
}

const OPEN_TEA = {
  id: 'opentea', title: 'OpenTea', short: 'OpenTea', category: 'Ứng dụng ngành chè', tone: 'green', icon: 'leaf',
} as const

const ASSISTANT = {
  id: 'assistant', title: 'Trợ lý OpenCoop', short: 'Trợ lý', category: 'Trò chuyện trong OS', tone: 'blue', icon: 'chat',
} as const

const DX_STUDIO = {
  id: 'dx-studio', title: 'Chuyển đổi số & DTI', short: 'DTI · HPDI', category: 'Đo lường & lộ trình CĐS', tone: 'blue', icon: 'sliders',
} as const

const BUILTIN_APPS = CORE_WORKSPACE_APPS.flatMap(app => app.id === 'home' ? [app, DX_STUDIO, OPEN_TEA, ASSISTANT] : [app])
const CORE_AREA_APPS: Record<string, string | undefined> = {
  chat: 'assistant',
  assistant: 'assistant',
  documents: 'files',
  members: 'members',
  households: 'members',
  ai: 'agent',
  conversations: 'agent',
  'care-queue': 'agent',
  notes: 'notes',
  'dx-journey': 'dx-studio',
  'data-quality': 'dx-studio',
  diagnostics: 'dx-studio',
  'app-store': 'store',
}

export function workspaceAppCatalog(items: NavItem[], demo = false): WorkspaceCatalogApp[] {
  const apps = new Map<string, WorkspaceCatalogApp>(
    BUILTIN_APPS.map(app => [app.id, { ...app, routes: [] }]),
  )
  for (const item of items) {
    const [, , area, pluginId] = item.href.split('/')
    const plugin = area === 'apps' && pluginId
    const id = plugin
      ? `plugin:${pluginId}`
      : area === 'dashboard' && pluginId === 'dti-hpdi'
        ? 'dx-studio'
        : item.pack === 'tea-core'
          ? 'opentea'
          : CORE_AREA_APPS[area] ?? 'home'
    let app = apps.get(id)
    if (!app) {
      const title = item.appName || pluginId
      app = { id, title, short: title, category: 'Tiện ích của HTX', icon: 'grid', tone: 'slate', routes: [] }
      apps.set(id, app)
    }
    app.routes.push(item)
  }

  // Local utilities stay available when Postgres quick-notes flag is off; sample windows open only in demo without server menu.
  for (const app of CORE_WORKSPACE_APPS) {
    const hasServerRoutes = (apps.get(app.id)?.routes.length ?? 0) > 0
    if ((app.id === 'notes' && !hasServerRoutes) || (demo && items.length === 0)) apps.get(app.id)!.windowId = app.id
  }
  const catalog = Array.from(apps.values())
  for (const app of catalog) {
    if (app.id === 'opentea') app.launchHref = app.routes[0]?.href
    if (app.id.startsWith('plugin:')) {
      app.launchHref = (app.routes.find(route => route.href.split('/').length === 4) ?? app.routes[0])?.href
    }
  }
  return catalog.filter(app => app.routes.length > 0 || app.windowId)
}
