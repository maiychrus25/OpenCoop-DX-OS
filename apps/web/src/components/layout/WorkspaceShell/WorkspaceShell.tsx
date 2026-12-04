// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { NotificationBell } from '@/components/ui'
import { ThemeToggle } from '@/components/ui/ThemeToggle'
import { ArrowUpRight, List, MessageCircle, PanelLeft, Pin, PinOff, X } from 'lucide-react'
import { usePathname } from 'next/navigation'
import {
  DEFAULT_PALETTE,
  PALETTE_STORAGE_KEY,
  THEME_STORAGE_KEY,
  applyPalette,
  applyTheme,
  readStoredPalette,
  readStoredTheme,
  type PaletteChoice,
  type ThemeChoice,
} from '@/components/ui/ThemeToggle/theme'
import { ROLE_LABELS, isHumanRole, type HumanRole } from '@/lib/auth/roles'
import { activeNavHref, type NavItem } from '../Sidebar/Sidebar'
import { LockScreen } from './LockScreen'
import {
  AgentWorkspaceApp,
  CORE_WORKSPACE_APPS,
  FilesWorkspaceApp,
  HomeWorkspaceApp,
  MembersWorkspaceApp,
  NotesWorkspaceApp,
  StoreWorkspaceApp,
  type HomeTileEntry,
  type ToneName,
} from './WorkspaceApps'
import { DEMO_HOME_TILES, SAMPLE_PROPOSALS } from './workspace-demo-data'
import { workspaceAppCatalog, type WorkspaceCatalogApp } from './workspace-app-catalog'
import { WorkspaceIcon, type WorkspaceIconName } from './WorkspaceIcons'
import {
  AppContextMenu,
  ControlCenterModal,
  HelpModal,
  LauncherModal,
  ProfileModal,
  SpotlightModal,
  useAppMenuTriggers,
  WorkspaceAssistant,
  type AppMenuTarget,
  type CommandEntry,
} from './WorkspaceOverlays'
import {
  CORE_APP_TITLES,
  EMPTY_NOTE_DATA,
  clearWorkspaceDemoData,
  isDemoWindowId,
  computeStageMetrics,
  DEMO_BAND_HEIGHT,
  constrainRect,
  defaultRect,
  defaultWorkspacePreferences,
  formatVietnamShortDate,
  formatVietnamTime,
  isAppWindow,
  loadDockPins,
  loadLocalNote,
  loadWorkspacePreferences,
  removeLegacyPrefsKey,
  saveLocalNote,
  saveDockPins,
  saveWorkspacePreferences,
  type CoreAppId,
  type ProposalDecision,
  type WallpaperChoice,
  type WindowInstance,
  type WorkspaceId,
  type WorkspaceWindowId,
  type WorkspaceNoteData,
  type WorkspacePreferences,
} from './workspace-prefs'
import styles from './WorkspaceShell.module.css'

/** Per open-work source (menu href): 'answered' when its count is real, 'failed' when the query failed. A source missing here is unknown. */
export type BadgeStatuses = Record<string, 'answered' | 'failed'>

export interface WorkspaceShellProps {
  children: React.ReactNode
  role: string
  roles?: HumanRole[]
  userName: string
  userId?: string
  htxCode?: string | null
  navItems: NavItem[]
  badgeStatus?: BadgeStatuses
  dashboardTitle?: string
  htxName?: string
  htxLocation?: string
  phone?: string
  /** Workspace demo mode: shows the "Chế độ trình diễn" band. Set by the server from DXOS_WORKSPACE_DEMO. */
  demo?: boolean
  /** Workspace Spotlight search for members, parcels and lots; the server decides (DXOS_WORKSPACE_ENTITY_SEARCH). */
  entitySearch?: boolean
  /** Optional System Bar pill shortcut to the 3-lens DTI · HPDI · Vitality studio. */
  hpdiPill?: { label: string; href: string }
}

type ActiveOverlay = 'launcher' | 'spotlight' | 'control' | 'profile' | 'help' | null

const ASSISTANT_TITLE = 'Trợ lý OpenCoop'

const ROLE_WORKSPACE_PAGES: Record<string, string[]> = {
  accountant: ['dashboard', 'weighing', 'leaf-tickets', 'settlements', 'reports'],
  officer: ['dashboard', 'journal', 'farm-zones', 'schedule', 'diseases'],
  farmer: ['dashboard', 'schedule', 'ledger', 'journal', 'diagnosis'],
}

const DOCK_TONE_CLASS: Record<ToneName, string> = {
  green: styles.dockToneHome,
  blue: styles.dockToneFiles,
  coral: styles.dockToneMembers,
  violet: styles.dockToneAgent,
  amber: styles.dockToneStore,
  slate: styles.dockToneCtrl,
}

const APP_META_MAP: Record<Exclude<CoreAppId, 'route'>, { icon: WorkspaceIconName }> =
  CORE_WORKSPACE_APPS.reduce(
    (acc, item) => {
      acc[item.id] = { icon: item.icon }
      return acc
    },
    {} as Record<Exclude<CoreAppId, 'route'>, { icon: WorkspaceIconName }>,
  )

/** True when `page` is the catalogue route itself or a page under it (a household or lot detail). */
// A page that could leave its route is refused, so no window opens: a dot segment (ended by /, ?, # or the end), an encoded dot,
// a backslash (browsers read it as a slash), or any control character or space (the URL parser strips some, so ".\t." can become "..").
export function isRoutePage(routeHref: string, page: string | undefined): boolean {
  if (page === undefined) return false
  if (page !== routeHref && !page.startsWith(`${routeHref}/`)) return false
  return !/(^|\/)\.\.?([/?#]|$)/.test(page) && !/%2e/i.test(page) && !/[\\\x00-\x20]|%5c|%09|%0a|%0d/i.test(page)
}

function getRoleLabel(role: string): string {
  return isHumanRole(role) ? ROLE_LABELS[role] : role
}

function resolveSubRouteTitle(pathname: string | null, navItems: NavItem[]): string | undefined {
  if (!pathname) return undefined
  if (pathname === '/' || pathname.endsWith('/dashboard')) return undefined
  const matched = navItems
    .filter((item) => [item.href, ...(item.match ?? [])].some((href) => pathname === href || pathname.startsWith(`${href}/`)))
    .sort((a, b) => b.href.length - a.href.length)[0]
  return matched?.label || 'Trang nghiệp vụ'
}

function OpenTeaSidebar({ items, current }: { items: NavItem[]; current: NavItem }) {
  const [open, setOpen] = useState(false)
  const menuId = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const activeLink = useRef<HTMLAnchorElement>(null)

  useLayoutEffect(() => {
    const link = activeLink.current
    if (!link || getComputedStyle(link).visibility === 'hidden') return
    link.scrollIntoView?.({ block: 'nearest' })
    if (open) link.focus({ preventScroll: true })
  }, [current.href, open])

  const close = () => {
    setOpen(false)
    trigger.current?.focus()
  }

  return (
    <>
      <button ref={trigger} type="button" className={styles.openTeaMenuButton} aria-expanded={open}
        aria-controls={menuId} onClick={() => setOpen(!open)}>
        <PanelLeft size={17} aria-hidden="true" />
        Các trang OpenTea
      </button>
      <button type="button" className={styles.openTeaBackdrop} hidden={!open} tabIndex={-1}
        aria-label="Đóng sidebar OpenTea" onClick={close} />
      <aside className={styles.openTeaSidebar} data-open={open} onKeyDown={event => {
        if (event.key !== 'Escape' || !open) return
        event.preventDefault()
        event.stopPropagation()
        close()
      }}>
        <header className={styles.openTeaSidebarHeader}>
          <WorkspaceIcon name="leaf" size={18} />
          <strong>OpenTea</strong>
          <button type="button" className={styles.openTeaCloseButton} aria-label="Đóng các trang OpenTea" onClick={close}>
            <X size={18} aria-hidden="true" />
          </button>
        </header>
        <nav id={menuId} className={styles.openTeaNav} aria-label="Chức năng OpenTea">
          {items.map(item => (
            <Link key={item.href} href={item.href} prefetch={false}
              aria-current={item === current ? 'page' : undefined}
              ref={item === current ? activeLink : undefined}
              onClick={() => { if (open) close() }}>
              {item.icon && <span className={styles.openTeaNavIcon} aria-hidden="true">{item.icon}</span>}
              <span>{item.label}</span>
            </Link>
          ))}
        </nav>
      </aside>
    </>
  )
}

export function WorkspaceFrameContent({ role, navItems, dashboardTitle, children }: Pick<
  WorkspaceShellProps, 'role' | 'navItems' | 'dashboardTitle' | 'children'
>) {
  const pathname = usePathname()
  const teaRoutes = navItems.filter(item => !item.hidden && item.pack === 'tea-core' && item.href.startsWith(`/${role}/`))
  const teaRoute = teaRoutes.find(({ href }) => pathname === href || pathname?.startsWith(href + '/'))
  const roleTabs = ROLE_WORKSPACE_PAGES[role]?.flatMap(page =>
    navItems.filter(item => !item.hidden && item.href === `/${role}/${page}`),
  ) ?? []
  const activeRoleTab = roleTabs.find(({ href }) => pathname === href || pathname?.startsWith(href + '/'))
  const isChat = navItems.some(item => !item.hidden && item.href === `/${role}/chat` && item.href === pathname)
  const isDashboard = Boolean(dashboardTitle && pathname === `/${role}/dashboard`)
  const body = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0
  }, [pathname])
  useEffect(() => {
    const syncColors = (event: StorageEvent) => {
      if (event.key === THEME_STORAGE_KEY) applyTheme(readStoredTheme() ?? 'light')
      if (event.key === PALETTE_STORAGE_KEY) applyPalette(readStoredPalette())
    }
    window.addEventListener('storage', syncColors)
    return () => window.removeEventListener('storage', syncColors)
  }, [])

  return (
    <div className={styles.embeddedWorkspace} data-workspace-embedded>
      <div className={teaRoute ? styles.openTeaLayout : styles.windowContent}>
        {teaRoute && <OpenTeaSidebar items={[...roleTabs.filter(item => item.pack !== 'tea-core'), ...teaRoutes]} current={teaRoute} />}
        <div className={styles.windowBody} ref={body}>
          <div data-workspace-route className={isChat ? styles.chatFrame : isDashboard ? styles.dashboardFrame : styles.routeFrame}>
            {!teaRoute && activeRoleTab && roleTabs.length > 1 && (
              <nav className={styles.roleWorkspaceNav} aria-label={dashboardTitle}>
                {roleTabs.map(item => (
                  <Link key={item.href} href={item.href} prefetch={false} aria-current={item === activeRoleTab ? 'page' : undefined}>
                    {item.label}
                  </Link>
                ))}
              </nav>
            )}
            {children}
          </div>
        </div>
      </div>
    </div>
  )
}

export const WorkspaceShell: React.FC<WorkspaceShellProps> = ({
  children,
  role,
  roles,
  userName,
  userId,
  htxCode,
  navItems,
  badgeStatus,
  dashboardTitle,
  htxName,
  demo = false,
  entitySearch = false,
  hpdiPill,
}) => {
  const pathname = usePathname()
  // One key per account: userId, htxCode and role. The display name can repeat, so it never keys storage. A session without
  // userId gets '': the storage functions then read and store nothing, and its state lives in this mount only.
  const noteNamespace = userId ? `account:${JSON.stringify([userId, htxCode ?? null, role])}` : ''
  const windowNamespace = useRef(noteNamespace)
  const isDashboardRoute = Boolean(dashboardTitle && pathname === `/${role}/dashboard`)
  const chatItem = navItems.find((item) => !item.hidden && item.href === `/${role}/chat`)
  const chatRole = role === 'manager' || role === 'officer' || role === 'accountant' ? role : null
  const isChatRoute = Boolean(chatItem && pathname === chatItem.href)
  const routePreset = isChatRoute ? 'assistant' : isDashboardRoute ? 'home' : 'route'
  const subRouteTitle = isChatRoute ? ASSISTANT_TITLE : isDashboardRoute ? dashboardTitle : resolveSubRouteTitle(pathname, navItems)
  const routeItems = useMemo(() => {
    const menu = new Map(navItems.filter((item) => !item.hidden && item.href.startsWith(`/${role}/`))
      .map((item) => [item.href, item]))
    return Array.from(menu.values(), (item) => {
      const [, , area, appId] = item.href.split('/')
      return {
        ...item,
        group: item.pack === 'tea-core' ? 'OpenTea' : (area === 'apps' && appId) || item.group || 'Trang nghiệp vụ',
      }
    })
  }, [navItems, role])
  const launcherApps = useMemo(() => workspaceAppCatalog(routeItems, demo), [routeItems, demo])
  const launcherCurrentHref = activeNavHref(pathname, routeItems) ?? undefined
  const openTea = launcherApps.find(app => app.id === 'opentea')
  const openTeaRoute = openTea?.routes.find(({ href }) => pathname === href || pathname?.startsWith(href + '/'))
  const routeBody = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (routeBody.current) routeBody.current.scrollTop = 0
  }, [pathname])
  const roleTabs = ROLE_WORKSPACE_PAGES[role]?.flatMap((page) =>
    routeItems.filter((item) => item.href === `/${role}/${page}`),
  ) ?? []
  const activeRoleTab = roleTabs.find((item) => pathname === item.href || pathname?.startsWith(item.href + '/'))
  const dashboardShortcutLabel = role === 'manager' ? 'Mở bảng điều hành H-P-D-I' : `Mở ${dashboardTitle}`
  const notificationItem = routeItems.find((item) => item.href === `/${role}/notifications`)


  const [mounted, setMounted] = useState(false)
  const [viewport, setViewport] = useState<{ w: number; h: number }>({ w: 1280, h: 800 })
  const [prefs, setPrefs] = useState<WorkspacePreferences>(() => defaultWorkspacePreferences(1280, 628))
  const [note, setNote] = useState<WorkspaceNoteData>(EMPTY_NOTE_DATA)
  const [notePersistent, setNotePersistent] = useState(true)
  const [palette, setPalette] = useState<PaletteChoice>(DEFAULT_PALETTE)
  const [theme, setTheme] = useState<ThemeChoice>('light')
  const [overlay, setOverlay] = useState<ActiveOverlay>(null)
  const [appMenu, setAppMenu] = useState<AppMenuTarget | null>(null)
  const dockLauncherRef = useRef<HTMLButtonElement>(null)
  const appMenuTrigger = useAppMenuTriggers(setAppMenu)
  const [launcherAppId, setLauncherAppId] = useState<string | null>(null)
  const [dockPins, setDockPins] = useState<string[]>([])
  useEffect(() => setDockPins(loadDockPins(noteNamespace)), [noteNamespace])
  useEffect(() => removeLegacyPrefsKey(role, userName, htxName), [role, userName, htxName])
  useEffect(() => setAppMenu(null), [pathname, noteNamespace])
  const [locked, setLocked] = useState(false)
  const [now, setNow] = useState<Date>(() => new Date())
  const [toastMsg, setToastMsg] = useState<string | null>(null)
  const toastTimerRef = useRef<number | null>(null)
  const lastFocusRef = useRef<HTMLElement | null>(null)

  const scale = prefs.scalePercent / 100
  const bandOffset = demo ? DEMO_BAND_HEIGHT : 0
  const metrics = computeStageMetrics(viewport.w, viewport.h, prefs.scalePercent, bandOffset)

  const showToast = useCallback((message: string) => {
    setToastMsg(message)
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current)
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg(null)
    }, 3200)
  }, [])

  // Initial client hydration from storage & URL hash (#lock)
  useEffect(() => {
    const vw = window.innerWidth
    const vh = window.innerHeight
    setViewport({ w: vw, h: vh })

    const loaded = loadWorkspacePreferences(noteNamespace, vw, vh, bandOffset, demo)
    const stage = computeStageMetrics(vw, vh, loaded.scalePercent, bandOffset)
    const routeWindow = loaded.windows.find((window) => window.id === 'route')
    if (subRouteTitle && routeWindow?.title !== subRouteTitle) {
      const crossesChat = isChatRoute || routeWindow?.title === ASSISTANT_TITLE
      loaded.windows = [
        ...loaded.windows.filter((window) => window.id !== 'route'),
        {
          id: 'route',
          title: subRouteTitle,
          workspace: loaded.workspace,
          rect: (!crossesChat && routeWindow?.rect) || defaultRect(routePreset, stage.stageW, stage.stageH, stage.stageBottom),
          minimized: false,
          maximized: !crossesChat && Boolean(routeWindow?.maximized),
          z: Math.max(30, ...loaded.windows.map((window) => window.z + 1)),
        },
      ]
    }
    const sameAccount = windowNamespace.current === noteNamespace
    windowNamespace.current = noteNamespace
    setPrefs(prev => ({
      ...loaded,
      windows: [...loaded.windows, ...(sameAccount ? prev.windows.filter(window => isAppWindow(window.id)) : [])],
    }))

    const loadedNote = loadLocalNote(noteNamespace, demo)
    setNote(loadedNote.note)
    setNotePersistent(loadedNote.persistent)

    setPalette(readStoredPalette())
    setTheme(readStoredTheme() ?? 'light')
    setLocked(window.location.hash === '#lock')
    setNow(new Date())
    setMounted(true)
  }, [noteNamespace, subRouteTitle, isChatRoute, routePreset, bandOffset, demo])

  // Keep local state in sync with <html data-theme / data-palette>
  useEffect(() => {
    const syncAttributes = () => {
      const domTheme = document.documentElement.getAttribute('data-theme')
      const domPalette = document.documentElement.getAttribute('data-palette')
      if (domTheme === 'dark' || domTheme === 'light') {
        setTheme(domTheme)
      }
      if (domPalette === 'graphite' || domPalette === 'emerald') {
        setPalette(domPalette)
      }
    }
    const observer = new MutationObserver(syncAttributes)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-palette'],
    })
    return () => observer.disconnect()
  }, [])

  // Persist workspace preferences
  useEffect(() => {
    if (!mounted) return
    saveWorkspacePreferences(noteNamespace, prefs, demo)
  }, [mounted, noteNamespace, prefs, demo])

  // Viewport resize listener & hashchange (#lock)
  useEffect(() => {
    const onResize = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight })
    }
    const onHashChange = () => {
      setLocked(window.location.hash === '#lock')
    }
    const clockInterval = window.setInterval(() => setNow(new Date()), 15_000)

    window.addEventListener('resize', onResize)
    window.addEventListener('hashchange', onHashChange)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('hashchange', onHashChange)
      window.clearInterval(clockInterval)
    }
  }, [])

  // Global keyboard shortcuts (Ctrl/Cmd + K and Escape)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (locked) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setAppMenu(null)
        lastFocusRef.current = document.activeElement as HTMLElement | null
        setOverlay((prev) => (prev === 'spotlight' ? null : 'spotlight'))
        return
      }
      if (event.key === 'Escape' && overlay !== null) {
        event.preventDefault()
        setOverlay(null)
        window.requestAnimationFrame(() => lastFocusRef.current?.focus())
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [locked, overlay])

  const openOverlay = useCallback((next: ActiveOverlay) => {
    setAppMenu(null)
    lastFocusRef.current = document.activeElement as HTMLElement | null
    setOverlay(next)
  }, [])

  const closeOverlay = useCallback(() => {
    setAppMenu(null)
    setOverlay(null)
    window.requestAnimationFrame(() => lastFocusRef.current?.focus())
  }, [])

  const openLauncher = () => {
    setLauncherAppId(null)
    openOverlay('launcher')
  }

  const dismissAppMenu = (restoreFocus: boolean) => {
    const target = appMenu?.button
    setAppMenu(null)
    if (restoreFocus) window.requestAnimationFrame(() => (target?.isConnected ? target : dockLauncherRef.current)?.focus())
  }

  const toggleDockPin = (id: string) => {
    const next = dockPins.includes(id) ? dockPins.filter(pin => pin !== id) : [...dockPins, id]
    setDockPins(next)
    saveDockPins(noteNamespace, next)
  }

  const updateNote = useCallback(
    (next: WorkspaceNoteData) => {
      setNote(next)
      const persisted = saveLocalNote(noteNamespace, next)
      setNotePersistent(persisted)
    },
    [noteNamespace],
  )

  const focusWindow = useCallback((id: WorkspaceWindowId) => {
    setPrefs((prev) => {
      const maxZ = prev.windows.reduce((m, w) => Math.max(m, w.z), 10)
      return {
        ...prev,
        windows: prev.windows.map((w) =>
          w.id === id ? { ...w, minimized: false, z: maxZ + 1 } : w,
        ),
      }
    })
  }, [])

  const openAppWindow = useCallback(
    (id: WorkspaceWindowId) => {
      // With the demo off the sample windows have no entry point; core apps open their real route instead.
      if (!demo && isDemoWindowId(id)) return
      setPrefs((prev) => {
        const activeWs = prev.workspace
        const maxZ = prev.windows.reduce((m, w) => Math.max(m, w.z), 10)
        const existing = prev.windows.find((w) => w.id === id && w.workspace === activeWs)
        if (existing) {
          return {
            ...prev,
            windows: prev.windows.map((w) =>
              w.id === id && w.workspace === activeWs
                ? {
                    ...w,
                    minimized: false,
                    z: maxZ + 1,
                    rect: constrainRect(w.rect, metrics.stageW, metrics.stageH),
                  }
                : w,
            ),
          }
        }
        const other = prev.windows.find((w) => w.id === id)
        if (other) {
          return {
            ...prev,
            windows: prev.windows.map((w) =>
              w.id === id
                ? {
                    ...w,
                    workspace: activeWs,
                    minimized: false,
                    z: maxZ + 1,
                    rect: constrainRect(w.rect, metrics.stageW, metrics.stageH),
                  }
                : w,
            ),
          }
        }
        if (isAppWindow(id)) return prev
        const newWin: WindowInstance = {
          id,
          title: id === 'route' && subRouteTitle ? subRouteTitle : CORE_APP_TITLES[id],
          workspace: activeWs,
          rect: defaultRect(id === 'route' ? routePreset : id, metrics.stageW, metrics.stageH, metrics.stageBottom),
          minimized: false,
          maximized: false,
          z: maxZ + 1,
        }
        return {
          ...prev,
          windows: [...prev.windows, newWin],
        }
      })
    },
    [demo, metrics.stageW, metrics.stageH, metrics.stageBottom, subRouteTitle, routePreset],
  )

  const toggleMaximizeWindow = useCallback((id: WorkspaceWindowId) => {
    setPrefs((prev) => {
      const maxZ = prev.windows.reduce((m, w) => Math.max(m, w.z), 10)
      return {
        ...prev,
        windows: prev.windows.map((w) =>
          w.id === id ? { ...w, maximized: !w.maximized, z: maxZ + 1 } : w,
        ),
      }
    })
  }, [])

  const minimizeWindow = useCallback((id: WorkspaceWindowId) => {
    setPrefs((prev) => ({
      ...prev,
      windows: prev.windows.map((w) =>
        w.id === id ? { ...w, minimized: true } : w,
      ),
    }))
  }, [])

  const closeWindow = useCallback((id: WorkspaceWindowId) => {
    setPrefs((prev) => ({
      ...prev,
      windows: prev.windows.filter((w) => w.id !== id),
    }))
  }, [])

  const switchWorkspace = useCallback((target: WorkspaceId) => {
    setPrefs((prev) => ({
      ...prev,
      workspace: target,
    }))
  }, [])

  const triggerLock = useCallback(() => {
    setAppMenu(null)
    setOverlay(null)
    if (window.location.hash !== '#lock') {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#lock`)
    }
    setLocked(true)
  }, [])

  const handleProposalDecision = useCallback(
    (id: string, decision: ProposalDecision) => {
      setPrefs((prev) => ({
        ...prev,
        decisions: { ...prev.decisions, [id]: decision },
      }))
      showToast('Đã cập nhật quyết định trong bản mẫu.')
    },
    [showToast],
  )

  const handleProposalUndo = useCallback((id: string) => {
    setPrefs((prev) => {
      const nextDecisions = { ...prev.decisions }
      delete nextDecisions[id]
      return { ...prev, decisions: nextDecisions }
    })
  }, [])

  const handleToggleDemoInstall = useCallback(
    (id: string) => {
      setPrefs((prev) => {
        const exists = prev.installedDemos.includes(id)
        const nextList = exists
          ? prev.installedDemos.filter((item) => item !== id)
          : [...prev.installedDemos, id]
        showToast(exists ? 'Đã gỡ trạng thái cài thử.' : 'Đã cài thử trong bản thiết kế.')
        return { ...prev, installedDemos: nextList }
      })
    },
    [showToast],
  )

  const handleWindowDragStart = (win: WindowInstance, event: React.PointerEvent<HTMLDivElement>) => {
    if (viewport.w <= 800 || win.maximized || event.button !== 0) return
    const target = event.target as HTMLElement
    if (target.closest('button')) return
    event.preventDefault()
    focusWindow(win.id)

    const startX = event.clientX
    const startY = event.clientY
    const origin = constrainRect(win.rect, metrics.stageW, metrics.stageH)

    const onMove = (moveEvent: PointerEvent) => {
      const dx = (moveEvent.clientX - startX) / scale
      const dy = (moveEvent.clientY - startY) / scale
      const nextRect = constrainRect(
        { ...origin, x: origin.x + dx, y: origin.y + dy },
        metrics.stageW,
        metrics.stageH,
      )
      setPrefs((prev) => ({
        ...prev,
        windows: prev.windows.map((w) => (w.id === win.id ? { ...w, rect: nextRect } : w)),
      }))
    }

    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const handleWindowResizeStart = (win: WindowInstance, event: React.PointerEvent<HTMLDivElement>) => {
    if (viewport.w <= 800 || win.maximized || event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    focusWindow(win.id)

    const startX = event.clientX
    const startY = event.clientY
    const origin = constrainRect(win.rect, metrics.stageW, metrics.stageH)

    const onMove = (moveEvent: PointerEvent) => {
      const dw = (moveEvent.clientX - startX) / scale
      const dh = (moveEvent.clientY - startY) / scale
      const nextRect = constrainRect(
        { ...origin, w: origin.w + dw, h: origin.h + dh },
        metrics.stageW,
        metrics.stageH,
      )
      setPrefs((prev) => ({
        ...prev,
        windows: prev.windows.map((w) => (w.id === win.id ? { ...w, rect: nextRect } : w)),
      }))
    }

    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  // Same neutral label the role layouts use for a cooperative without a profile; never a sample cooperative name.
  const htxDisplay = htxName?.trim() || 'Chưa cập nhật'
  const roleLabel = getRoleLabel(role)
  const remainingProposals = useMemo(
    () => (demo ? SAMPLE_PROPOSALS.filter((p) => !prefs.decisions[p.id]).length : 0),
    [demo, prefs.decisions],
  )
  // Home tiles: the demo's fixed tiles, or with the demo off the apps the catalog lists (real routes or local utilities).
  // With the demo off each tile carries the open items of its routes, from the menu badges the layout computed.
  const homeTiles = useMemo<HomeTileEntry[]>(
    () => demo
      ? DEMO_HOME_TILES.slice()
      : launcherApps
        .filter((app) => app.id !== 'home')
        .map((app) => ({
          id: app.id,
          title: app.title,
          sub: app.category,
          icon: app.icon,
          tone: app.tone,
          badge: app.routes.reduce((sum, item) => sum + Number(navItems.find((nav) => nav.href === item.href)?.badge ?? 0), 0),
        })),
    [demo, launcherApps, navItems],
  )

  // Open items of the home window (demo off): the routes of the catalogue app 'home' (tasks, notifications) have no tile, so they are listed.
  // A missing or zero count shows nothing: the shell cannot tell zero from unknown, so it makes no "nothing open" claim.
  const homeRoutes = new Set(launcherApps.find(app => app.id === 'home')?.routes.map(item => item.href))
  const homeOpenItems = demo ? [] : navItems
    .filter(item => homeRoutes.has(item.href) && Number(item.badge ?? 0) > 0)
    .map(item => ({ href: item.href, label: item.label, count: Number(item.badge) }))
  // The home says "nothing to do" only when the layout answered every open-work source of the role and each count is zero.
  // A failed source, or a role with no source (or a demo), gets no such sentence; a failed one gets an error line instead.
  // Fail closed: a failed status counts even for a route the menu does not list; only the all-zero check reads the menu.
  const statusValues = demo ? [] : Object.values(badgeStatus ?? {})
  const workSources = demo ? [] : navItems.filter(item => badgeStatus?.[item.href] !== undefined)
  // A status for a route the menu does not list cannot be read as zero, so it also blocks the sentence.
  const everySourceListed = Object.keys(badgeStatus ?? {}).every(href => navItems.some(item => item.href === href))
  const workStatus: 'cleared' | 'failed' | null = statusValues.includes('failed')
    ? 'failed'
    : everySourceListed && workSources.length > 0 && workSources.every(item => Number(item.badge ?? 0) === 0)
      ? 'cleared'
      : null
  // The Spotlight searches members and lots only when the switch is on, the role is manager or officer, and the cooperative
  // has the tea pack: the search route answers 200 with no data without it, which would read as "not found".
  const searchRole = entitySearch && (role === 'manager' || role === 'officer') && routeItems.some(item => item.pack === 'tea-core')
    ? role
    : undefined
  const frameApps = useMemo(() => new Map(launcherApps.map(app => [`app:${app.id}`, app])), [launcherApps])
  const windows = useMemo(() => prefs.windows.filter(win => !isAppWindow(win.id) ||
    (windowNamespace.current === noteNamespace && frameApps.get(win.id)?.routes.some(item => isRoutePage(item.href, win.href))),
  ), [frameApps, noteNamespace, prefs.windows])
  const workspaceWindows = useMemo(() => {
    const visible = windows.filter((w) => w.workspace === prefs.workspace && !w.minimized)
    return [...visible].sort((a, b) => a.z - b.z)
  }, [windows, prefs.workspace])

  const activeTopWindowId =
    workspaceWindows.length > 0 ? workspaceWindows[workspaceWindows.length - 1].id : null

  const openWindowIds = useMemo(
    () => new Set(windows.filter((w) => w.workspace === prefs.workspace).map((w) => w.id)),
    [windows, prefs.workspace],
  )

  const runningApps = launcherApps.filter(app => !dockPins.includes(app.id) && openWindowIds.has(`app:${app.id}`))
  const dockApps = [...dockPins.flatMap(id => {
    const app = launcherApps.find(item => item.id === id)
    return app ? [app] : []
  }), ...runningApps]

  const ownerAppForPathname = useMemo(() => {
    if (!pathname) return null
    const ranked = launcherApps
      .map((candidate) => {
        const bestLen = candidate.routes
          .filter((route) => isRoutePage(route.href, pathname))
          .reduce((max, route) => Math.max(max, route.href.length), -1)
        return { id: candidate.id, bestLen }
      })
      .filter((entry) => entry.bestLen >= 0)
      .sort((a, b) => b.bestLen - a.bestLen)
    return ranked[0]?.id ?? null
  }, [launcherApps, pathname])

  // A page under a catalogue route (a household or lot detail) opens in that route's app window, preferring longest matching prefix.
  const openCatalogRoute = useCallback((href: string) => {
    const under = (route: NavItem) => isRoutePage(route.href, href)
    const app = launcherApps
      .map((candidate) => {
        const bestLen = candidate.routes
          .filter(under)
          .reduce((max, route) => Math.max(max, route.href.length), -1)
        return { candidate, bestLen }
      })
      .filter((entry) => entry.bestLen >= 0)
      .sort((a, b) => b.bestLen - a.bestLen)[0]?.candidate
    if (!app) return
    if (overlay === 'launcher') closeOverlay()
    if (href === pathname && subRouteTitle) {
      openAppWindow('route')
      return
    }
    const id = `app:${app.id}` as const
    const bestRoute = [...app.routes].filter(under).sort((a, b) => b.href.length - a.href.length)[0]
    const title = app.id === 'opentea' || app.id === 'assistant' || app.id.startsWith('plugin:')
      ? app.title
      : bestRoute!.label
    setPrefs(prev => {
      const existing = prev.windows.find(win => win.id === id)
      const z = Math.max(10, ...prev.windows.map(win => win.z)) + 1
      const rect = defaultRect(
        app.id === 'assistant' ? 'assistant' : 'route',
        metrics.stageW, metrics.stageH, metrics.stageBottom,
      )
      const next: WindowInstance = {
        id, title, href, workspace: prev.workspace,
        rect: existing?.rect ?? rect,
        maximized: existing?.maximized ?? false,
        minimized: false, z,
      }
      if (!existing) {
        if (app.id !== 'assistant') {
          const offset = (prev.windows.filter(win => isAppWindow(win.id)).length % 5) * 26
          next.rect = constrainRect({ ...rect, x: rect.x + offset, y: rect.y + offset }, metrics.stageW, metrics.stageH)
        }
        return { ...prev, windows: [...prev.windows, next] }
      }
      return { ...prev, windows: prev.windows.map(win => win.id === id ? next : win) }
    })
  }, [closeOverlay, launcherApps, metrics.stageH, metrics.stageW, metrics.stageBottom, openAppWindow, overlay, pathname, subRouteTitle])

  const openAppFunctions = (app: WorkspaceCatalogApp) => {
    setLauncherAppId(app.id)
    if (overlay !== 'launcher') openOverlay('launcher')
  }

  const windowForApp = (app: WorkspaceCatalogApp): WorkspaceWindowId | null => {
    const frameId = `app:${app.id}` as const
    if (openWindowIds.has(frameId)) return frameId
    const id = app.windowId ?? (ownerAppForPathname === app.id ? 'route' : null)
    return id && openWindowIds.has(id) ? id : null
  }

  const openCatalogApp = (app: WorkspaceCatalogApp) => {
    const windowId = windowForApp(app)
    if (windowId) {
      if (overlay === 'launcher') closeOverlay()
      openAppWindow(windowId)
    } else if (app.launchHref || app.routes.length === 1) {
      openCatalogRoute(app.launchHref ?? app.routes[0].href)
    } else if (app.routes.length > 1) {
      openAppFunctions(app)
    } else if (app.windowId) {
      if (overlay === 'launcher') closeOverlay()
      openAppWindow(app.windowId)
    }
  }

  const openHomeTile = (id: string) => {
    if (demo) {
      openAppWindow(id as Exclude<CoreAppId, 'route'>)
      return
    }
    const app = launcherApps.find((candidate) => candidate.id === id)
    if (app) openCatalogApp(app)
  }

  const menuApp = appMenu && launcherApps.find(app => app.id === appMenu.appId)
  const menuWindow = menuApp && windowForApp(menuApp)

  const isMobileViewport = viewport.w <= 800
  const displayedWindows =
    isMobileViewport && workspaceWindows.length > 0
      ? [workspaceWindows[workspaceWindows.length - 1]]
      : workspaceWindows
  const assistantWindowId = windows.find(win => win.id === 'app:assistant')?.id ?? (isChatRoute ? 'route' : undefined)
  const assistantWindowVisible = displayedWindows.some(win => win.id === assistantWindowId)

  const commands: CommandEntry[] = useMemo(() => {
    const items: CommandEntry[] = routeItems.map((item) => ({
      id: `page:${item.href}`,
      title: item.label,
      sub: item.group,
      icon: item.pack === 'tea-core' ? 'leaf' : 'panels',
      tone: item.pack === 'tea-core' ? 'green' : 'slate',
      hint: 'Mở',
      onSelect: () => openCatalogRoute(item.href),
    }))
    const realTitles = new Set(routeItems.map((item) => item.label))
    // Sample apps are listed only in the demo; the local notes utility is always listed.
    items.push(...CORE_WORKSPACE_APPS.filter((app) => !realTitles.has(app.title) && (demo || app.id === 'notes')).map((app) => ({
      id: `app:${app.id}`,
      title: app.title,
      sub: app.id === 'notes' ? app.category : `Bản mẫu · ${app.category}`,
      icon: app.icon,
      tone: app.tone,
      hint: 'Mở',
      onSelect: () => openAppWindow(app.id),
    })))
    if (subRouteTitle && !routeItems.some((item) => item.href === pathname)) {
      items.push({
        id: 'app:route',
        title: subRouteTitle,
        sub: 'Trang nghiệp vụ đang mở',
        icon: 'panels',
        tone: 'slate',
        hint: 'Mở',
        onSelect: () => openAppWindow('route'),
      })
    }
    const nextTheme: ThemeChoice = theme === 'light' ? 'dark' : 'light'
    items.push(
      {
        id: 'action:profile',
        title: 'Tài khoản và vai trò',
        sub: 'Thông tin đăng nhập và chuyển vai trò',
        icon: 'users',
        tone: 'slate',
        hint: 'Mở',
        onSelect: () => openOverlay('profile'),
      },
      {
        id: 'action:theme',
        title: theme === 'light' ? 'Chuyển sang giao diện tối' : 'Chuyển sang giao diện sáng',
        sub: 'Cá nhân hóa · dark / light',
        icon: theme === 'light' ? 'moon' : 'sun',
        tone: 'slate',
        hint: 'Mở',
        onSelect: () => {
          applyTheme(nextTheme)
          setTheme(nextTheme)
        },
      },
      {
        id: 'action:workspace',
        title: prefs.workspace === 'general' ? 'Mở không gian Tập trung' : 'Về không gian chung',
        sub: 'Chuyển workspace · giữ công việc đang mở',
        icon: 'focus',
        tone: 'green',
        hint: 'Mở',
        onSelect: () => switchWorkspace(prefs.workspace === 'general' ? 'focus' : 'general'),
      },
      {
        id: 'action:lock',
        title: 'Khóa màn hình',
        sub: 'Tạm nghỉ · xác thực lại phiên làm việc',
        icon: 'lock',
        tone: 'coral',
        hint: 'Mở',
        onSelect: triggerLock,
      },
      {
        id: 'action:control',
        title: 'Trung tâm điều khiển',
        sub: 'Giao diện, hình nền và chuyển động',
        icon: 'sliders',
        tone: 'slate',
        hint: 'Mở',
        onSelect: () => openOverlay('control'),
      },
    )
    return items
  }, [demo, openAppWindow, openCatalogRoute, openOverlay, pathname, prefs.workspace, routeItems, subRouteTitle, switchWorkspace, theme, triggerLock])

  const initial = userName.trim().charAt(0).toUpperCase() || 'U'

  return (
    <div
      className={styles.desktopRoot}
      style={{ '--ws-scale': scale } as React.CSSProperties}
      data-palette={palette}
      data-theme={theme}
      data-wallpaper={prefs.wallpaper}
      data-reduced-motion={prefs.reducedMotion ? 'true' : undefined}
      data-has-window={displayedWindows.length > 0 ? 'true' : 'false'}
      data-demo={demo ? 'true' : undefined}
      data-testid="workspace-shell"
    >
      <div className={styles.wallpaper} aria-hidden="true" />
      {demo && <div className={styles.demoBand} role="status">Chế độ trình diễn: dữ liệu mẫu</div>}

      <header className={styles.systemBar}>
        <div className={styles.brandArea}>
          <button
            type="button"
            className={styles.brandButton}
            aria-label="OpenCoop — mở tất cả ứng dụng"
            onClick={openLauncher}
          >
            <Image
              src={palette === 'graphite' ? '/workspace/mark-slate.svg' : '/workspace/mark.svg'}
              width={28}
              height={28}
              alt=""
              priority
              className={styles.brandMark}
            />
            <span className={styles.brandInline}>
              <strong>OpenCoop</strong>{' '}
              <span className={styles.brandTag}>DX-OS</span>
            </span>
          </button>
          <span className={styles.barDivider} aria-hidden="true" />
          <button
            type="button"
            className={styles.tenantButton}
            aria-label={`Hợp tác xã và tài khoản ${userName}`}
            onClick={() => openOverlay('profile')}
          >
            <span>{htxDisplay}</span>
            <WorkspaceIcon name="chevron" size={14} />
          </button>
        </div>

        <nav className={styles.workspaceSwitch} aria-label="Không gian làm việc">
          <button
            type="button"
            aria-label="Không gian chung"
            title="Không gian chung"
            aria-pressed={prefs.workspace === 'general'}
            className={`${styles.workspaceBtn} ${
              prefs.workspace === 'general' ? styles.workspaceBtnActive : ''
            }`}
            onClick={() => switchWorkspace('general')}
          >
            <WorkspaceIcon name="panels" size={15} />
            <span className={styles.workspaceBtnLabel}>Không gian chung</span>
          </button>
          <button
            type="button"
            aria-label="Tập trung"
            title="Tập trung"
            aria-pressed={prefs.workspace === 'focus'}
            className={`${styles.workspaceBtn} ${
              prefs.workspace === 'focus' ? styles.workspaceBtnActive : ''
            }`}
            onClick={() => switchWorkspace('focus')}
          >
            <WorkspaceIcon name="focus" size={15} />
            <span className={styles.workspaceBtnLabel}>Tập trung</span>
          </button>
        </nav>

        {dashboardTitle && (
          isDashboardRoute ? (
            <button
              type="button"
              className={styles.dashboardShortcut}
              aria-label={dashboardShortcutLabel}
              onClick={() => openAppWindow('route')}
            >
              {role === 'manager' ? 'H·P·D·I' : 'Tổng quan'}
            </button>
          ) : (
            <Link href={`/${role}/dashboard`} className={styles.dashboardShortcut} aria-label={dashboardShortcutLabel}>
              {role === 'manager' ? 'H·P·D·I' : 'Tổng quan'}
            </Link>
          )
        )}

        {hpdiPill && (
          pathname === hpdiPill.href ? (
            <button
              type="button"
              className={styles.dashboardShortcut}
              aria-label={hpdiPill.label}
              onClick={() => openCatalogRoute(hpdiPill.href)}
            >
              {hpdiPill.label}
            </button>
          ) : (
            <Link href={hpdiPill.href} className={styles.dashboardShortcut} aria-label={hpdiPill.label}>
              {hpdiPill.label}
            </Link>
          )
        )}

        <div className={styles.systemActions}>
          <button
            type="button"
            className={styles.systemIconBtn}
            aria-label="Tìm kiếm ứng dụng và lệnh"
            title="Tìm kiếm · Ctrl / ⌘ K"
            onClick={() => openOverlay('spotlight')}
          >
            <WorkspaceIcon name="search" size={18} />
          </button>

          <button
            type="button"
            className={`${styles.systemIconBtn} ${styles.systemHelp}`}
            onClick={() => openOverlay('help')}
          >
            <WorkspaceIcon name="keyboard" size={16} />
            <span>Phím tắt</span>
          </button>

          {notificationItem && <NotificationBell role={role} className={styles.workspaceBell} />}

          <button
            type="button"
            className={styles.systemIconBtn}
            aria-label="Mở trung tâm điều khiển"
            title="Trung tâm điều khiển"
            onClick={() => openOverlay('control')}
          >
            <WorkspaceIcon name="sliders" size={18} />
          </button>

          <ThemeToggle className={styles.systemThemeToggle} />

          <span className={styles.barDivider} aria-hidden="true" />

          <button
            type="button"
            className={styles.avatarButton}
            aria-label={`Tài khoản của ${userName}`}
            title="Tài khoản"
            onClick={() => openOverlay('profile')}
          >
            {initial}
          </button>
        </div>
      </header>

      {mounted && prefs.showClock && (
        <aside className={styles.desktopClock} aria-label="Ngày và giờ hiện tại tại Việt Nam">
          <div className={styles.clockEyebrow}>{formatVietnamShortDate(now)}</div>
          <div className={styles.clockLine}>
            <time className={styles.desktopClockTime} dateTime={now.toISOString()}>
              {formatVietnamTime(now)}
            </time>
            <span className={styles.clockMessage}>
              Cùng nhau,
              <br />
              đi xa hơn.
            </span>
          </div>
        </aside>
      )}

      <div className={styles.desktopCaption}>
        <WorkspaceIcon name="sparkles" size={32} />
        <span>
          MỘT KHÔNG GIAN.
          <br />
          NHIỀU KHẢ NĂNG.
        </span>
      </div>

      <main id="workspace-main">
        {displayedWindows.length === 0 && (
          <section
            className={styles.emptyDesktop}
            aria-label="Bàn làm việc đang trống"
            data-testid="empty-desktop"
          >
            <WorkspaceIcon name="focus" size={42} />
            <h1 className={styles.emptyTitle}>Khoảng trống cho ý tưởng.</h1>
            <p className={styles.emptyCopy}>Mở một ứng dụng để bắt đầu công việc.</p>
            <button
              type="button"
              className={styles.emptyActionBtn}
              onClick={openLauncher}
            >
              Mở ứng dụng
            </button>
          </section>
        )}
        {windows.map((win) => {
          const isAssistant = win.id === 'app:assistant' || (win.id === 'route' && isChatRoute)
          const framed = isAppWindow(win.id)
          const app = framed ? frameApps.get(win.id) : undefined
          const clamped = constrainRect(win.rect, metrics.stageW, metrics.stageH)
          const iconName: WorkspaceIconName =
            isAppWindow(win.id) ? app?.icon ?? 'panels' : win.id === 'route' ? openTeaRoute ? 'leaf' : 'panels' : APP_META_MAP[win.id].icon
          const leftFooter = win.id === 'notes' ? 'Ghi chú cá nhân' : `${htxDisplay} · ${roleLabel}`
          const rightFooter =
            win.id === 'notes'
              ? 'Lưu cục bộ'
              : framed || win.id === 'route'
                ? !framed && isDashboardRoute ? 'Dữ liệu HTX' : 'Không gian nghề'
                : demo ? 'Dữ liệu minh họa' : 'Không gian làm việc'
          const isActive = activeTopWindowId === win.id

          return (
            <section
              key={win.id}
              role="region"
              hidden={!displayedWindows.includes(win) || (framed && locked)}
              aria-label={win.title}
              data-window-id={win.id}
              data-active={isActive ? 'true' : 'false'}
              className={[
                styles.osWindow,
                isAssistant ? styles.osWindowAssistant : '',
                win.maximized ? styles.osWindowMaximized : '',
              ].join(' ')}
              style={{
                left: clamped.x,
                top: metrics.stageTop + clamped.y,
                width: clamped.w,
                height: clamped.h,
                zIndex: 20 + workspaceWindows.indexOf(win),
              }}
              onPointerDown={() => focusWindow(win.id)}
            >
              <div
                className={styles.windowBar}
                onPointerDown={(e) => handleWindowDragStart(win, e)}
                onDoubleClick={() => toggleMaximizeWindow(win.id)}
              >
                <div className={styles.windowBarTitleGroup}>
                  <span className={styles.windowBarIcon}>
                    {win.id === 'route' && isChatRoute
                      ? <MessageCircle size={15} aria-hidden="true" />
                      : <WorkspaceIcon name={iconName} size={15} />}
                  </span>
                  <span className={styles.windowTitle}>{win.title}</span>
                  <span className={styles.windowKind}>{win.id === 'route' && openTeaRoute ? 'OpenTea' : 'OpenCoop'}</span>
                </div>

                <div className={styles.windowControls}>
                  <button
                    type="button"
                    className={styles.winCtrlBtn}
                    aria-label={`Thu nhỏ ${win.title}`}
                    title="Thu nhỏ"
                    onClick={(e) => {
                      e.stopPropagation()
                      minimizeWindow(win.id)
                    }}
                  >
                    <WorkspaceIcon name="minimize" size={13} />
                  </button>
                  <button
                    type="button"
                    className={`${styles.winCtrlBtn} ${styles.windowMaximizeBtn}`}
                    aria-label={
                      win.maximized
                        ? `Khôi phục kích thước ${win.title}`
                        : `Phóng lớn cửa sổ ${win.title}`
                    }
                    title={win.maximized ? 'Khôi phục' : 'Phóng lớn'}
                    onClick={(e) => {
                      e.stopPropagation()
                      toggleMaximizeWindow(win.id)
                    }}
                  >
                    <WorkspaceIcon name={win.maximized ? 'restore' : 'maximize'} size={13} />
                  </button>
                  <button
                    type="button"
                    className={`${styles.winCtrlBtn} ${styles.winCtrlClose}`}
                    aria-label={`Đóng ${win.title}`}
                    title="Đóng"
                    onClick={(e) => {
                      e.stopPropagation()
                      closeWindow(win.id)
                    }}
                  >
                    <WorkspaceIcon name="x" size={13} />
                  </button>
                </div>
              </div>

              <div className={win.id === 'route' && openTeaRoute ? styles.openTeaLayout : styles.windowContent}>
                {win.id === 'route' && openTea && openTeaRoute && (
                  <OpenTeaSidebar items={[...roleTabs.filter(item => item.pack !== 'tea-core'), ...openTea.routes]} current={openTeaRoute} />
                )}

                <div className={styles.windowBody} ref={win.id === 'route' ? routeBody : undefined}>
                  {framed && win.href && (
                    <iframe
                      className={styles.workspaceAppFrame}
                      data-workspace-app={win.id}
                      src={win.href}
                      title={win.title}
                      allowFullScreen
                      onLoad={event => {
                        const content = event.currentTarget.contentDocument
                        if (!content) return
                        const { pathname, search } = new URL(content.URL)
                        if (pathname === '/login' || pathname === '/unauthorized') {
                          window.location.assign(pathname + search)
                          return
                        }
                        const focus = () => focusWindow(win.id)
                        content.addEventListener('pointerdown', focus, true)
                        content.addEventListener('focusin', focus)
                        content.addEventListener('keydown', key => {
                          if (key.defaultPrevented || !(key.ctrlKey || key.metaKey) || key.key.toLowerCase() !== 'k') return
                          key.preventDefault()
                          window.dispatchEvent(new KeyboardEvent('keydown', { key: key.key, ctrlKey: key.ctrlKey, metaKey: key.metaKey }))
                        })
                      }}
                    />
                  )}
                  {win.id === 'home' && (
                    <HomeWorkspaceApp
                      demo={demo}
                      htxDisplay={htxDisplay}
                      roleLabel={roleLabel}
                      tiles={homeTiles}
                      openItems={homeOpenItems}
                      workStatus={workStatus}
                      onOpenRoute={openCatalogRoute}
                      remainingProposals={remainingProposals}
                      onOpenTile={openHomeTile}
                      onOpenApp={(appId) => openAppWindow(appId)}
                      onOpenSettings={() => openOverlay('control')}
                    />
                  )}
                  {win.id === 'files' && <FilesWorkspaceApp />}
                  {win.id === 'members' && <MembersWorkspaceApp htxDisplay={htxDisplay} />}
                  {win.id === 'agent' && (
                    <AgentWorkspaceApp
                      decisions={prefs.decisions}
                      onDecide={handleProposalDecision}
                      onUndo={handleProposalUndo}
                    />
                  )}
                  {win.id === 'store' && (
                    <StoreWorkspaceApp
                      installedDemos={prefs.installedDemos}
                      onToggleDemoInstall={handleToggleDemoInstall}
                      onOpenApp={(appId) => openAppWindow(appId)}
                    />
                  )}
                  {win.id === 'notes' && (
                    <NotesWorkspaceApp
                      title={note.title}
                      body={note.body}
                      storagePersistent={notePersistent}
                      onChange={updateNote}
                    />
                  )}
                  {win.id === 'route' && (
                    <div data-workspace-route className={isChatRoute ? styles.chatFrame : isDashboardRoute ? styles.dashboardFrame : styles.routeFrame}>
                      {!openTeaRoute && activeRoleTab && roleTabs.length > 1 && (
                        <nav className={styles.roleWorkspaceNav} aria-label={dashboardTitle}>
                          {roleTabs.map((item) => (
                            <Link key={item.href} href={item.href} prefetch={false} aria-current={item === activeRoleTab ? 'page' : undefined}>
                              {item.label}
                            </Link>
                          ))}
                        </nav>
                      )}
                      {children}
                    </div>
                  )}
                </div>
              </div>

              <div className={styles.windowStatus}>
                <span className={styles.windowStatusContext}>{leftFooter}</span>
                <span className={styles.windowStatusSample}>{rightFooter}</span>
              </div>

              {!win.maximized && (
                <div
                  className={styles.resizeHandle}
                  aria-hidden="true"
                  onPointerDown={(e) => handleWindowResizeStart(win, e)}
                />
              )}
            </section>
          )
        })}
      </main>

      {demo && (
        <footer className={styles.desktopFooter}>
          <span className={styles.prototypeTag}>Bản thiết kế tương tác</span>
        </footer>
      )}

      <div className={styles.dockWrap}>
        <nav
          className={`${styles.dock} ${dockApps.length > 5 ? styles.dockCompact : ''} ${dockApps.length > 10 ? styles.dockScrollable : ''}`}
          aria-label="Thanh ứng dụng Dock"
          data-app-menu={appMenu?.origin === 'dock' ? 'open' : undefined}
        >
          <div className={styles.dockSlot}>
            <button
              ref={dockLauncherRef}
              type="button"
              className={`${styles.dockItem} ${styles.dockLauncherBtn}`}
              aria-label="Tất cả ứng dụng"
              title="Tất cả ứng dụng"
              onClick={openLauncher}
            >
              <WorkspaceIcon name="grid" size={23} />
            </button>
            <span className={styles.dockCaption} aria-hidden="true">Ứng dụng</span>
            <span className={styles.dockTooltip} aria-hidden="true">
              Tất cả ứng dụng
            </span>
            <span className={`${styles.dockDot} ${styles.dockDotHidden}`} aria-hidden="true" />
          </div>

          <span className={styles.dockSep} aria-hidden="true" />

          {dockApps.map(app => {
            const windowId = windowForApp(app)
            const isActive = windowId !== null && activeTopWindowId === windowId
            const tone = app.id === 'notes' ? styles.dockToneNotes : DOCK_TONE_CLASS[app.tone]
            return (
              <div key={app.id} className={styles.dockSlot}>
                <button
                  type="button" className={`${styles.dockItem} ${tone} ${isActive ? styles.dockItemActive : ''}`}
                  aria-label={app.title} title={app.title} aria-current={isActive ? 'true' : undefined}
                  {...appMenuTrigger(app.id, 'dock', appMenu?.origin === 'dock' && appMenu.appId === app.id)}
                  onClick={() => openCatalogApp(app)}
                >
                  <WorkspaceIcon name={app.icon} size={23} />
                </button>
                <span className={styles.dockCaption} aria-hidden="true">{app.short}</span>
                <span className={styles.dockTooltip} aria-hidden="true">{app.title}</span>
                <span className={`${styles.dockDot} ${isActive ? styles.dockDotActive : ''} ${!windowId ? styles.dockDotHidden : ''}`} aria-hidden="true" />
              </div>
            )
          })}

          <span className={`${styles.dockSep} ${styles.dockCtrlSep}`} aria-hidden="true" />

          <div className={`${styles.dockSlot} ${styles.dockCtrlSlot}`}>
            <button
              type="button"
              className={`${styles.dockItem} ${styles.dockToneCtrl}`}
              aria-label="Trung tâm điều khiển"
              title="Trung tâm điều khiển"
              onClick={() => openOverlay('control')}
            >
              <WorkspaceIcon name="sliders" size={24} />
            </button>
            <span className={styles.dockCaption} aria-hidden="true">Cài đặt</span>
            <span className={styles.dockTooltip} aria-hidden="true">
              Trung tâm điều khiển
            </span>
            <span className={`${styles.dockDot} ${styles.dockDotHidden}`} aria-hidden="true" />
          </div>
        </nav>
      </div>

      {toastMsg && (
        <div className={styles.wsToast} role="status" aria-live="polite">
          <WorkspaceIcon name="check" size={18} />
          <span>{toastMsg}</span>
        </div>
      )}

      <LauncherModal
        open={overlay === 'launcher'}
        htxDisplay={htxDisplay}
        roleLabel={roleLabel}
        apps={launcherApps}
        selectedApp={launcherApps.find(app => app.id === launcherAppId)}
        currentHref={launcherCurrentHref}
        menuAppId={appMenu?.origin === 'launcher' ? appMenu.appId : undefined}
        onBack={() => setLauncherAppId(null)}
        onClose={closeOverlay}
        onOpenApp={openCatalogApp}
        onOpenRoute={openCatalogRoute}
        appMenuTrigger={appMenuTrigger}
      />

      {appMenu && menuApp && (
        <AppContextMenu
          target={appMenu} title={menuApp.title} scale={scale} onDismiss={dismissAppMenu}
          actions={[
            {
              label: menuWindow ? 'Hiện cửa sổ' : 'Mở',
              icon: <ArrowUpRight size={16} aria-hidden="true" />,
              onSelect: () => {
                dismissAppMenu(appMenu.origin === 'dock' && (Boolean(menuWindow) || Boolean(menuApp.launchHref) || menuApp.routes.length < 2))
                if (menuWindow) {
                  if (appMenu.origin === 'launcher') closeOverlay()
                  openAppWindow(menuWindow)
                } else openCatalogApp(menuApp)
              },
            },
            ...(menuApp.launchHref && menuApp.routes.length > 1 ? [{
              label: 'Chức năng',
              icon: <List size={16} aria-hidden="true" />,
              onSelect: () => { dismissAppMenu(false); openAppFunctions(menuApp) },
            }] : []),
            {
              label: dockPins.includes(menuApp.id) ? 'Bỏ ghim khỏi Dock' : 'Ghim vào Dock',
              icon: dockPins.includes(menuApp.id) ? <PinOff size={16} aria-hidden="true" /> : <Pin size={16} aria-hidden="true" />,
              onSelect: () => { toggleDockPin(menuApp.id); dismissAppMenu(true) },
            },
            ...(menuWindow ? [{
              label: 'Đóng cửa sổ',
              icon: <X size={16} aria-hidden="true" />,
              onSelect: () => { closeWindow(menuWindow); dismissAppMenu(true) },
            }] : []),
          ]}
        />
      )}

      {chatItem && chatRole && !locked && (
        <WorkspaceAssistant
          key={`${noteNamespace}:${isChatRoute ? 'route' : 'panel'}`}
          role={chatRole}
          htxCode={htxCode}
          routeOpen={assistantWindowId ? assistantWindowVisible : undefined}
          onToggleRoute={assistantWindowId ? () => {
            if (assistantWindowVisible) minimizeWindow(assistantWindowId)
            else openAppWindow(assistantWindowId)
          } : undefined}
        />
      )}

      <SpotlightModal
        open={overlay === 'spotlight'}
        commands={commands}
        searchRole={searchRole}
        onOpenResult={openCatalogRoute}
        onClose={closeOverlay}
      />

      <ControlCenterModal
        open={overlay === 'control'}
        palette={palette}
        theme={theme}
        wallpaper={prefs.wallpaper}
        reducedMotion={prefs.reducedMotion}
        showClock={prefs.showClock}
        scalePercent={prefs.scalePercent}
        onScaleChange={(scalePercent) => setPrefs((prev) => ({ ...prev, scalePercent }))}
        onPaletteChange={(choice) => setPalette(choice)}
        onThemeChange={(choice) => setTheme(choice)}
        onWallpaperChange={(choice: WallpaperChoice) =>
          setPrefs((prev) => ({ ...prev, wallpaper: choice }))
        }
        onToggleReducedMotion={() =>
          setPrefs((prev) => ({ ...prev, reducedMotion: !prev.reducedMotion }))
        }
        onToggleClock={() =>
          setPrefs((prev) => ({ ...prev, showClock: !prev.showClock }))
        }
        onLockScreen={triggerLock}
        onOpenProfile={() => openOverlay('profile')}
        onClose={closeOverlay}
      />

      <ProfileModal
        open={overlay === 'profile'}
        userName={userName}
        role={role}
        roleLabel={roleLabel}
        roles={roles ?? []}
        htxDisplay={htxDisplay}
        onOpenSettings={() => openOverlay('control')}
        onLockScreen={triggerLock}
        onSignOut={() => clearWorkspaceDemoData(noteNamespace)}
        onClose={closeOverlay}
      />

      <HelpModal open={overlay === 'help'} onClose={closeOverlay} />

      <LockScreen
        open={locked}
        userName={userName}
        userId={userId}
        role={role}
        htxCode={htxCode}
        roleLabel={roleLabel}
        htxName={htxDisplay}
        palette={palette}
        theme={theme}
        wallpaper={prefs.wallpaper}
        reducedMotion={prefs.reducedMotion}
        onPaletteChange={(choice) => setPalette(choice)}
        onThemeChange={(choice) => setTheme(choice)}
        onUnlock={() => setLocked(false)}
      />
    </div>
  )
}
