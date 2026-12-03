// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import dynamic from 'next/dynamic'
import { ArrowLeft, LogOut, UserCircle } from 'lucide-react'
import { signOutAction } from '@/app/actions/signout-action'
import { RoleSwitcher } from '@/components/layout/RoleSwitcher'
import { isHumanRole, type HumanRole } from '@/lib/auth/roles'
import {
  applyPalette,
  applyTheme,
  type PaletteChoice,
  type ThemeChoice,
} from '@/components/ui/ThemeToggle/theme'
import type { ToneName } from './WorkspaceApps'
import type { WorkspaceCatalogApp } from './workspace-app-catalog'
import { WorkspaceIcon, type WorkspaceIconName } from './WorkspaceIcons'
import { MAX_WORKSPACE_SCALE, MIN_WORKSPACE_SCALE, normalizeSearchText, type CoreAppId, type WallpaperChoice } from './workspace-prefs'
import appStyles from './WorkspaceApps.module.css'
import styles from './WorkspaceShell.module.css'

const TONE_CLASS: Record<ToneName, string> = {
  blue: appStyles.toneBlue,
  coral: appStyles.toneCoral,
  violet: appStyles.toneViolet,
  green: appStyles.toneGreen,
  amber: appStyles.toneAmber,
  slate: appStyles.toneSlate,
}

const AssistantChat = dynamic(() => import('@/components/ui/chat-interface/chat-interface').then(module => module.ChatInterface), {
  loading: () => <p className={styles.assistantLoading} role="status">Đang mở trợ lý…</p>,
})

export function WorkspaceAssistant({ role, htxCode, routeOpen, onToggleRoute }: {
  role: 'manager' | 'officer' | 'accountant'
  htxCode?: string | null
  routeOpen?: boolean
  onToggleRoute?: () => void
}) {
  const [state, setState] = useState<'idle' | 'open' | 'minimized'>('idle')
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLElement>(null)
  const controlsWindow = Boolean(onToggleRoute)
  const panelOpen = state === 'open' && !controlsWindow
  const expanded = routeOpen ?? panelOpen
  const label = expanded ? 'Thu gọn trợ lý' : 'Mở trợ lý OpenCoop'

  useLayoutEffect(() => {
    if (panelOpen) panel.current?.focus()
  }, [panelOpen])

  useEffect(() => {
    if (controlsWindow) setState(current => current === 'open' ? 'minimized' : current)
  }, [controlsWindow])

  const minimize = () => {
    setState('minimized')
    button.current?.focus()
  }

  return (
    <div className={styles.assistantWidget}>
      <button
        ref={button}
        type="button"
        className={styles.assistantBubble}
        aria-label={label}
        title={label}
        aria-expanded={expanded}
        aria-controls={state !== 'idle' ? 'workspace-assistant-panel' : undefined}
        onClick={onToggleRoute ?? (() => panelOpen ? minimize() : setState('open'))}
      >
        {expanded ? <WorkspaceIcon name="x" size={26} /> : (
          <span className={styles.assistantAvatar} aria-hidden="true">
            <span className={styles.assistantVisor}>
              <span />
              <span />
            </span>
            <span className={styles.assistantSpark} />
          </span>
        )}
      </button>
      {state !== 'idle' && (
        <section
          ref={panel}
          id="workspace-assistant-panel"
          className={styles.assistantPanel}
          aria-label="Trợ lý OpenCoop"
          tabIndex={-1}
          hidden={!panelOpen}
          onKeyDown={event => {
            if (event.key === 'Escape' && !event.currentTarget.querySelector('dialog[open]')) {
              event.preventDefault()
              event.stopPropagation()
              minimize()
            }
          }}
        >
          <AssistantChat role={role} workspace={{ htxCode }} onMinimize={minimize} />
        </section>
      )}
    </div>
  )
}

export interface CommandEntry {
  id: string
  title: string
  sub: string
  icon: WorkspaceIconName
  tone: ToneName
  hint: string
  onSelect: () => void
}

export interface AppMenuTarget {
  appId: string
  origin: 'launcher' | 'dock'
  button: HTMLButtonElement
  point?: { x: number; y: number }
}

export function useAppMenuTriggers(onOpen: (target: AppMenuTarget) => void) {
  const touch = useRef<{ target: AppMenuTarget; x: number; y: number; timer: number; opened: boolean } | null>(null)

  useEffect(() => () => window.clearTimeout(touch.current?.timer), [])

  return (
    appId: string,
    origin: AppMenuTarget['origin'],
    expanded: boolean,
  ): React.ButtonHTMLAttributes<HTMLButtonElement> => ({
    'aria-haspopup': 'menu',
    'aria-expanded': expanded,
    'aria-controls': expanded ? 'workspace-app-menu' : undefined,
    onContextMenu(event) {
      event.preventDefault()
      const press = touch.current
      if (press?.target.button === event.currentTarget) {
        window.clearTimeout(press.timer)
        if (press.opened) return
        press.opened = true
      }
      onOpen({
        appId, origin, button: event.currentTarget,
        point: event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : undefined,
      })
    },
    onKeyDown(event) {
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
      event.preventDefault()
      onOpen({ appId, origin, button: event.currentTarget })
    },
    onPointerDown(event) {
      window.clearTimeout(touch.current?.timer)
      touch.current = null
      if (event.pointerType !== 'touch') return
      const target = { appId, origin, button: event.currentTarget }
      const press = { target, x: event.clientX, y: event.clientY, timer: 0, opened: false }
      press.timer = window.setTimeout(() => {
        if (!target.button.isConnected) return
        press.opened = true
        onOpen(target)
      }, 500)
      touch.current = press
    },
    onPointerMove(event) {
      const press = touch.current
      if (press && !press.opened && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) {
        window.clearTimeout(press.timer)
        touch.current = null
      }
    },
    onPointerCancel() { window.clearTimeout(touch.current?.timer) },
    onPointerUp() { window.clearTimeout(touch.current?.timer) },
    onClickCapture(event) {
      if (touch.current?.opened && touch.current.target.button === event.currentTarget) {
        event.preventDefault()
        event.stopPropagation()
        touch.current = null
      }
    },
  })
}

export function AppContextMenu({ target, title, scale, actions, onDismiss }: {
  target: AppMenuTarget
  title: string
  scale: number
  actions: { label: string; icon: React.ReactNode; onSelect: () => void }[]
  onDismiss: (restoreFocus: boolean) => void
}) {
  const menuRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const menu = menuRef.current
    if (!menu) return
    const anchor = target.button.getBoundingClientRect()
    const { width, height } = menu.getBoundingClientRect()
    const x = target.point?.x ?? anchor.left
    const below = target.point?.y ?? anchor.bottom + 5
    const above = (target.origin === 'dock' ? anchor.top : target.point?.y ?? anchor.top) - height - 5
    const y = target.origin === 'dock' || below + height > window.innerHeight - 8 ? above : below
    menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - width - 8)) / scale}px`
    menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - height - 8)) / scale}px`
    menu.querySelector('button')?.focus({ preventScroll: true })
  }, [target, scale])

  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) onDismiss(false)
    }
    const resize = () => onDismiss(true)
    document.addEventListener('pointerdown', outside)
    window.addEventListener('resize', resize)
    return () => {
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('resize', resize)
    }
  }, [onDismiss])

  return (
    <div id="workspace-app-menu" ref={menuRef} className={styles.appContextMenu} role="menu" aria-label={`Tùy chọn ${title}`}
      onKeyDown={event => {
        if (event.key === 'Escape' || event.key === 'Tab') {
          event.preventDefault()
          event.stopPropagation()
          onDismiss(true)
          return
        }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
        event.preventDefault()
        const items = Array.from(event.currentTarget.querySelectorAll('button'))
        const index = items.indexOf(document.activeElement as HTMLButtonElement)
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
          : (index + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length
        items[next]?.focus()
      }}>
      {actions.map(action => (
        <button key={action.label} type="button" tabIndex={-1} role="menuitem" onClick={action.onSelect}>
          {action.icon}<span>{action.label}</span>
        </button>
      ))}
    </div>
  )
}

interface LauncherModalProps {
  open: boolean
  htxDisplay: string
  roleLabel: string
  apps: WorkspaceCatalogApp[]
  selectedApp?: WorkspaceCatalogApp
  /** The href of the page being shown, as chosen by activeNavHref: its entry in the pages list is marked as the current page. */
  currentHref?: string
  menuAppId?: string
  onBack: () => void
  onClose: () => void
  onOpenApp: (app: WorkspaceCatalogApp) => void
  onOpenRoute: (href: string) => void
  appMenuTrigger: ReturnType<typeof useAppMenuTriggers>
}

export const LauncherModal: React.FC<LauncherModalProps> = ({
  open, htxDisplay, roleLabel, apps, selectedApp, currentHref, menuAppId, onBack, onClose, onOpenApp, onOpenRoute, appMenuTrigger,
}) => {
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setQuery('')
    if (!open) return
    const raf = window.requestAnimationFrame(() => inputRef.current?.focus())
    return () => window.cancelAnimationFrame(raf)
  }, [open, selectedApp?.id])

  const normalizedQuery = normalizeSearchText(query)
  const filteredApps = apps.filter(app =>
    normalizeSearchText([app.title, app.category, ...app.routes.map(route => route.label)].join(' ')).includes(normalizedQuery),
  )
  const filteredRoutes = selectedApp?.routes.filter(route => normalizeSearchText(route.label).includes(normalizedQuery))

  if (!open) return null

  return (
    <div className={styles.modalBackdrop} role="presentation" onClick={(event) => {
      if (event.target === event.currentTarget) onClose()
    }}>
      <div
        className={`${styles.modalPanel} ${styles.launcherPanel}`}
        role="dialog" aria-modal="true" aria-labelledby="ws-launcher-title" data-testid="launcher-dialog"
        aria-owns={menuAppId ? 'workspace-app-menu' : undefined}
      >
        <div className={styles.panelHeading}>
          <div>
            {selectedApp ? (
              <button type="button" className={styles.launcherBack} onClick={onBack}>
                <ArrowLeft size={15} aria-hidden="true" /> Tất cả ứng dụng
              </button>
            ) : <div className={styles.panelEyebrow}>OPENCOOP WORKSPACE</div>}
            <h2 id="ws-launcher-title">{selectedApp?.title ?? 'Ứng dụng của anh'}</h2>
          </div>
          <button type="button" className={styles.modalCloseBtn} aria-label="Đóng danh sách ứng dụng" onClick={onClose}>
            <WorkspaceIcon name="x" size={18} />
          </button>
        </div>

        <label className={styles.launcherSearchWrap}>
          <WorkspaceIcon name="search" size={18} />
          <input
            ref={inputRef} type="search" className={styles.launcherSearchInput}
            placeholder={selectedApp ? `Tìm trong ${selectedApp.title}…` : 'Tìm ứng dụng…'}
            aria-label={selectedApp ? 'Tìm chức năng' : 'Tìm ứng dụng trong launcher'}
            value={query} onChange={(event) => setQuery(event.target.value)}
          />
        </label>

        {filteredRoutes ? (
          <section aria-label={selectedApp?.title}>
            {filteredRoutes.length === 0 && <p className={styles.spotlightEmpty}>Không tìm thấy chức năng phù hợp.</p>}
            <div className={styles.launcherGrid}>
              {filteredRoutes.map(item => (
                <Link key={item.href} href={item.href} prefetch={false} className={styles.launcherTile}
                  aria-current={item.href === currentHref ? 'page' : undefined} onClick={(event) => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                  event.preventDefault()
                  onOpenRoute(item.href)
                }}>
                  <span className={`${styles.launcherSquircle} ${TONE_CLASS[selectedApp?.tone ?? 'slate']}`} aria-hidden="true">{item.icon}</span>
                  <span className={styles.launcherTileTitle}>{item.label}</span>
                  {Boolean(item.badge) && <span className={styles.launcherTileSub}>{item.badge}</span>}
                </Link>
              ))}
            </div>
          </section>
        ) : (
          <>
            {filteredApps.length === 0 && <p className={styles.spotlightEmpty}>Không tìm thấy ứng dụng phù hợp.</p>}
            <div className={styles.launcherGrid}>
              {filteredApps.map(app => (
                <button key={app.id} type="button" className={styles.launcherTile} aria-label={app.title}
                  {...appMenuTrigger(app.id, 'launcher', menuAppId === app.id)} onClick={() => onOpenApp(app)}>
                  <span className={`${styles.launcherSquircle} ${TONE_CLASS[app.tone]}`}>
                    <WorkspaceIcon name={app.icon} size={26} />
                  </span>
                  <span className={styles.launcherTileTitle}>{app.short}</span>
                  <span className={styles.launcherTileSub}>{app.category}</span>
                </button>
              ))}
            </div>
          </>
        )}

        <div className={styles.launcherBottomBar}><span>{htxDisplay} · {roleLabel}</span></div>
      </div>
    </div>
  )
}

interface SpotlightModalProps {
  open: boolean
  commands: CommandEntry[]
  onClose: () => void
}

export const SpotlightModal: React.FC<SpotlightModalProps> = ({ open, commands, onClose }) => {
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [isComposing, setIsComposing] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) {
      setQuery('')
      setActiveIndex(0)
      return
    }
    const raf = window.requestAnimationFrame(() => inputRef.current?.focus())
    return () => window.cancelAnimationFrame(raf)
  }, [open])

  const filtered = useMemo(() => {
    const q = normalizeSearchText(query)
    if (!q) return commands
    return commands.filter((cmd) => normalizeSearchText(`${cmd.title} ${cmd.sub}`).includes(q))
  }, [commands, query])

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  if (!open) return null

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (isComposing || event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((prev) => (filtered.length ? (prev + 1) % filtered.length : 0))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((prev) => (filtered.length ? (prev - 1 + filtered.length) % filtered.length : 0))
    } else if (event.key === 'Enter' && filtered[activeIndex]) {
      event.preventDefault()
      filtered[activeIndex].onSelect()
      onClose()
    }
  }

  return (
    <div
      className={`${styles.modalBackdrop} ${styles.spotlightBackdrop}`}
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className={`${styles.modalPanel} ${styles.spotlightPanel}`}
        role="dialog"
        aria-modal="true"
        aria-label="Tìm nhanh ứng dụng và thao tác"
        data-testid="spotlight-dialog"
      >
        <div className={styles.spotlightInputWrap}>
          <WorkspaceIcon name="search" size={20} />
          <input
            ref={inputRef}
            role="combobox"
            aria-expanded={open}
            aria-label="Tìm ứng dụng hoặc thao tác"
            aria-controls="ws-spotlight-list"
            aria-autocomplete="list"
            aria-activedescendant={filtered[activeIndex] ? `ws-spotlight-option-${activeIndex}` : undefined}
            className={styles.spotlightInput}
            placeholder="Tìm ứng dụng hoặc thao tác…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            onCompositionStart={() => setIsComposing(true)}
            onCompositionEnd={() => setIsComposing(false)}
          />
          <button type="button" className={styles.keycap} aria-label="Đóng tìm kiếm" onClick={onClose}>
            Esc
          </button>
        </div>

        <div className={styles.spotlightSectionLabel}>ỨNG DỤNG &amp; THAO TÁC</div>
        <div id="ws-spotlight-list" role="listbox" className={styles.spotlightList}>
          {filtered.length === 0 ? (
            <div className={styles.spotlightEmpty}>Không thấy ứng dụng hoặc thao tác phù hợp.</div>
          ) : (
            filtered.map((cmd, idx) => (
              <button
                key={cmd.id}
                type="button"
                role="option"
                id={`ws-spotlight-option-${idx}`}
                aria-selected={idx === activeIndex}
                className={`${styles.spotlightRow} ${idx === activeIndex ? styles.spotlightRowActive : ''}`}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => {
                  cmd.onSelect()
                  onClose()
                }}
              >
                <span className={`${styles.spotlightRowIcon} ${TONE_CLASS[cmd.tone]}`}>
                  <WorkspaceIcon name={cmd.icon} size={18} />
                </span>
                <span className={styles.spotlightRowText}>
                  <strong>{cmd.title}</strong>
                  <small>{cmd.sub}</small>
                </span>
                <span className={styles.spotlightRowHint}>{cmd.hint}</span>
              </button>
            ))
          )}
        </div>

        <div className={styles.spotlightFooter}>
          <span>
            <kbd className={styles.keycap}>↑</kbd> <kbd className={styles.keycap}>↓</kbd> Di chuyển
          </span>
          <span>
            <kbd className={styles.keycap}>Enter</kbd> Mở
          </span>
          <span>OpenCoop Spotlight</span>
        </div>
      </div>
    </div>
  )
}

interface ControlCenterModalProps {
  open: boolean
  palette: PaletteChoice
  theme: ThemeChoice
  wallpaper: WallpaperChoice
  reducedMotion: boolean
  showClock: boolean
  scalePercent: number
  onScaleChange: (scalePercent: number) => void
  onPaletteChange: (choice: PaletteChoice) => void
  onThemeChange: (choice: ThemeChoice) => void
  onWallpaperChange: (choice: WallpaperChoice) => void
  onToggleReducedMotion: () => void
  onToggleClock: () => void
  onLockScreen: () => void
  onOpenProfile: () => void
  onClose: () => void
}

export const ControlCenterModal: React.FC<ControlCenterModalProps> = ({
  open,
  palette,
  theme,
  wallpaper,
  reducedMotion,
  showClock,
  scalePercent,
  onScaleChange,
  onPaletteChange,
  onThemeChange,
  onWallpaperChange,
  onToggleReducedMotion,
  onToggleClock,
  onLockScreen,
  onOpenProfile,
  onClose,
}) => {
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const raf = window.requestAnimationFrame(() => closeRef.current?.focus())
    return () => window.cancelAnimationFrame(raf)
  }, [open])

  if (!open) return null

  return (
    <div
      className={`${styles.modalBackdrop} ${styles.sidePanelBackdrop} ${styles.controlBackdrop}`}
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className={`${styles.modalPanel} ${styles.sidePanel}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ws-cc-title"
        data-testid="control-center-dialog"
      >
        <div className={styles.panelHeading}>
          <div>
            <div className={styles.panelEyebrow}>KHÔNG GIAN CỦA ANH</div>
            <h2 id="ws-cc-title">Trung tâm điều khiển</h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            className={styles.modalCloseBtn}
            aria-label="Đóng trung tâm điều khiển"
            onClick={onClose}
          >
            <WorkspaceIcon name="x" size={18} />
          </button>
        </div>

        <div className={styles.ccScale}>
          <label className={styles.ccScaleLabel} htmlFor="workspace-scale">
            <span>Tỷ lệ giao diện</span>
            <strong>{scalePercent}%</strong>
          </label>
          <input
            id="workspace-scale"
            type="range"
            min={MIN_WORKSPACE_SCALE}
            max={MAX_WORKSPACE_SCALE}
            value={scalePercent}
            aria-label="Tỷ lệ giao diện"
            aria-valuetext={`${scalePercent}%`}
            onChange={(event) => onScaleChange(event.currentTarget.valueAsNumber)}
          />
          <div className={styles.ccScaleLabel} aria-hidden="true">
            <span>{MIN_WORKSPACE_SCALE}%</span>
            <span>{MAX_WORKSPACE_SCALE}%</span>
          </div>
        </div>

        <section className={styles.ccSection}>
          <h3 className={styles.ccLabel}>Bảng màu</h3>
          <div className={styles.ccGridTwo}>
            <button
              type="button"
              aria-pressed={palette === 'graphite'}
              className={`${styles.paletteCard} ${palette === 'graphite' ? styles.ccOptionPressed : ''}`}
              onClick={() => {
                applyPalette('graphite')
                onPaletteChange('graphite')
              }}
            >
              <span className={styles.paletteDots} aria-hidden="true">
                <i className={`${styles.ccDot} ${styles.ccDotG1}`} />
                <i className={`${styles.ccDot} ${styles.ccDotG2}`} />
                <i className={`${styles.ccDot} ${styles.ccDotG3}`} />
              </span>
              <strong>Graphite</strong>
              <small>Sương bạc · Tinh giản</small>
            </button>

            <button
              type="button"
              aria-pressed={palette === 'emerald'}
              className={`${styles.paletteCard} ${palette === 'emerald' ? styles.ccOptionPressed : ''}`}
              onClick={() => {
                applyPalette('emerald')
                onPaletteChange('emerald')
              }}
            >
              <span className={styles.paletteDots} aria-hidden="true">
                <i className={`${styles.ccDot} ${styles.ccDotE1}`} />
                <i className={`${styles.ccDot} ${styles.ccDotE2}`} />
                <i className={`${styles.ccDot} ${styles.ccDotE3}`} />
              </span>
              <strong>Emerald</strong>
              <small>Tán xanh · Tự nhiên</small>
            </button>
          </div>
        </section>

        <section className={styles.ccSection}>
          <h3 className={styles.ccLabel}>Giao diện</h3>
          <div className={styles.ccGridTwo}>
            <button
              type="button"
              aria-pressed={theme === 'light'}
              className={`${styles.ccOptionTile} ${theme === 'light' ? styles.ccOptionPressed : ''}`}
              onClick={() => {
                applyTheme('light')
                onThemeChange('light')
              }}
            >
              <span className={styles.themePreview} aria-hidden="true">
                <i className={styles.themePreviewNoteCard} />
              </span>
              <span className={styles.ccOptionTileLabel}>
                <WorkspaceIcon name="sun" size={14} />
                <span>Sáng</span>
              </span>
            </button>

            <button
              type="button"
              aria-pressed={theme === 'dark'}
              className={`${styles.ccOptionTile} ${theme === 'dark' ? styles.ccOptionPressed : ''}`}
              onClick={() => {
                applyTheme('dark')
                onThemeChange('dark')
              }}
            >
              <span className={`${styles.themePreview} ${styles.darkPreview}`} aria-hidden="true">
                <i className={styles.themePreviewNoteCard} />
              </span>
              <span className={styles.ccOptionTileLabel}>
                <WorkspaceIcon name="moon" size={14} />
                <span>Tối</span>
              </span>
            </button>
          </div>
        </section>

        <section className={styles.ccSection}>
          <h3 className={styles.ccLabel}>Hình nền</h3>
          <div className={styles.ccGridTwo}>
            <button
              type="button"
              aria-pressed={wallpaper === 'canopy'}
              className={`${styles.ccOptionTile} ${styles.wallpaperTile} ${
                wallpaper === 'canopy' ? styles.ccOptionPressed : ''
              }`}
              onClick={() => onWallpaperChange('canopy')}
            >
              <span className={styles.wallpaperSwatch} aria-hidden="true" />
              <span>Địa hình</span>
            </button>

            <button
              type="button"
              aria-pressed={wallpaper === 'mist'}
              className={`${styles.ccOptionTile} ${styles.wallpaperTile} ${
                wallpaper === 'mist' ? styles.ccOptionPressed : ''
              }`}
              onClick={() => onWallpaperChange('mist')}
            >
              <span className={`${styles.wallpaperSwatch} ${styles.mistSwatch}`} aria-hidden="true" />
              <span>Sương mờ</span>
            </button>
          </div>
        </section>

        <section className={styles.ccSection}>
          <h3 className={styles.ccLabel}>Trải nghiệm</h3>
          <div className={styles.settingRow}>
            <span>
              <strong>Giảm chuyển động</strong>
              <small>Giao diện nhẹ và tĩnh hơn</small>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={reducedMotion}
              aria-label="Giảm chuyển động"
              className={`${styles.ccSwitch} ${reducedMotion ? styles.ccSwitchOn : ''}`}
              onClick={onToggleReducedMotion}
            >
              <span className={styles.ccSwitchThumb} />
            </button>
          </div>

          <div className={styles.settingRow}>
            <span>
              <strong>Đồng hồ desktop</strong>
              <small>Giờ Việt Nam · Asia/Ho_Chi_Minh</small>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={showClock}
              aria-label="Đồng hồ desktop"
              className={`${styles.ccSwitch} ${showClock ? styles.ccSwitchOn : ''}`}
              onClick={onToggleClock}
            >
              <span className={styles.ccSwitchThumb} />
            </button>
          </div>
        </section>

        <section className={styles.ccSection}>
          <h3 className={styles.ccLabel}>Phiên làm việc</h3>
          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={() => {
              onClose()
              onLockScreen()
            }}
          >
            <WorkspaceIcon name="lock" size={16} />
            <span>Khóa màn hình</span>
          </button>
          <button type="button" className={`${styles.secondaryBtn} ${styles.ccProfileButton}`} onClick={onOpenProfile}>
            <WorkspaceIcon name="users" size={16} />
            Tài khoản và vai trò
          </button>
        </section>

        <div className={styles.settingsFootnote}>
          <WorkspaceIcon name="monitor" size={17} />
          <p>Tùy chọn hiển thị lưu trên trình duyệt này. Trạng thái đăng nhập luôn xác thực với máy chủ.</p>
        </div>
      </div>
    </div>
  )
}

interface NotificationsPanelProps {
  open: boolean
  readAll: boolean
  onMarkReadAll: () => void
  onOpenApp: (id: CoreAppId) => void
  onClose: () => void
}

const SAMPLE_NOTIFICATIONS: ReadonlyArray<{
  id: string
  icon: WorkspaceIconName
  title: string
  body: string
  app: CoreAppId
  action: string
}> = [
  {
    id: 'ai-proposals',
    icon: 'sparkles',
    title: 'Đề xuất AI để anh xem xét',
    body: 'Xưởng AI đã chuẩn bị các kịch bản minh họa kèm bằng chứng.',
    app: 'agent',
    action: 'Xem đề xuất',
  },
  {
    id: 'shared-files',
    icon: 'files',
    title: 'Tài liệu chung đã sẵn sàng',
    body: 'Mở bộ tài liệu mẫu để thử tìm kiếm và xem nội dung.',
    app: 'files',
    action: 'Mở tài liệu',
  },
  {
    id: 'store-apps',
    icon: 'store',
    title: 'Khám phá ứng dụng theo ngành',
    body: 'Trải nghiệm cách OpenCoop mở rộng cho chè và thủy sản.',
    app: 'store',
    action: 'Khám phá',
  },
]

export const NotificationsPanel: React.FC<NotificationsPanelProps> = ({
  open,
  readAll,
  onMarkReadAll,
  onOpenApp,
  onClose,
}) => {
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const raf = window.requestAnimationFrame(() => closeRef.current?.focus())
    return () => window.cancelAnimationFrame(raf)
  }, [open])

  if (!open) return null

  return (
    <div
      className={`${styles.modalBackdrop} ${styles.sidePanelBackdrop}`}
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className={`${styles.modalPanel} ${styles.sidePanel}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ws-notif-title"
        data-testid="notifications-dialog"
      >
        <div className={styles.panelHeading}>
          <div>
            <div className={styles.panelEyebrow}>TRUNG TÂM THÔNG BÁO</div>
            <h2 id="ws-notif-title">Cập nhật của anh</h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            className={styles.modalCloseBtn}
            aria-label="Đóng thông báo"
            onClick={onClose}
          >
            <WorkspaceIcon name="x" size={18} />
          </button>
        </div>

        <div className={styles.notifToolbar}>
          <span className={styles.sampleBadge}>Dữ liệu minh họa</span>
          <button
            type="button"
            className={styles.notifMarkBtn}
            disabled={readAll}
            onClick={onMarkReadAll}
          >
            {readAll ? 'Tất cả đã đọc' : 'Đánh dấu đã đọc'}
          </button>
        </div>

        <div>
          {SAMPLE_NOTIFICATIONS.map((item) => (
            <article
              key={item.id}
              className={`${styles.notificationCard} ${readAll ? styles.notificationCardRead : ''}`}
            >
              <span className={styles.notificationIcon}>
                <WorkspaceIcon name={item.icon} size={17} />
              </span>
              <div className={styles.notificationBody}>
                <h3>{item.title}</h3>
                <p>{item.body}</p>
                <small>Thông báo mẫu</small>
                <button
                  type="button"
                  className={styles.notificationActionBtn}
                  onClick={() => {
                    onOpenApp(item.app)
                    onClose()
                  }}
                >
                  {item.action}
                </button>
              </div>
              {!readAll && <span className={styles.unreadDot} aria-label="Chưa đọc" />}
            </article>
          ))}
        </div>
      </div>
    </div>
  )
}

interface ProfileModalProps {
  open: boolean
  userName: string
  role: string
  roleLabel: string
  roles: HumanRole[]
  htxDisplay: string
  onOpenSettings: () => void
  onLockScreen: () => void
  onClose: () => void
}

export const ProfileModal: React.FC<ProfileModalProps> = ({
  open,
  userName,
  role,
  roleLabel,
  roles,
  htxDisplay,
  onOpenSettings,
  onLockScreen,
  onClose,
}) => {
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const raf = window.requestAnimationFrame(() => closeRef.current?.focus())
    return () => window.cancelAnimationFrame(raf)
  }, [open])

  if (!open) return null

  const initial = userName.trim().charAt(0).toUpperCase() || 'U'

  return (
    <div
      className={`${styles.modalBackdrop} ${styles.profileBackdrop}`}
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className={`${styles.modalPanel} ${styles.profilePanel}`}
        role="dialog"
        aria-modal="true"
        aria-label="Hồ sơ người dùng"
        data-testid="profile-dialog"
      >
        <div className={styles.profileHead}>
          <span className={styles.profileAvatar} aria-hidden="true">
            {initial}
          </span>
          <div>
            <h2>{userName}</h2>
            <p>Phiên làm việc hiện tại</p>
          </div>
          <button
            ref={closeRef}
            type="button"
            className={styles.modalCloseBtn}
            aria-label="Đóng tài khoản"
            onClick={onClose}
          >
            <WorkspaceIcon name="x" size={18} />
          </button>
        </div>

        <div className={styles.profileInfoBox}>
          <WorkspaceIcon name="building" size={24} />
          <div>
            <strong>{htxDisplay}</strong>
            <p>Vai trò: {roleLabel}</p>
          </div>
        </div>

        {roles.length >= 2 && isHumanRole(role) && (
          <div className={styles.profileActionsStack}>
            <RoleSwitcher roles={roles} active={role} />
          </div>
        )}

        <div className={styles.profileActionsStack}>
          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={() => {
              onClose()
              onOpenSettings()
            }}
          >
            Cá nhân hóa không gian
          </button>

          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={() => {
              onClose()
              onLockScreen()
            }}
          >
            <WorkspaceIcon name="lock" size={16} />
            <span>Khóa màn hình</span>
          </button>

          {isHumanRole(role) && (
            <Link href={`/${role}/profile`} className={styles.secondaryBtn} onClick={onClose}>
              <UserCircle size={16} aria-hidden="true" />
              <span>Tài khoản của tôi</span>
            </Link>
          )}

          <button
            type="button"
            className={`${styles.secondaryBtn} ${styles.profileDangerBtn}`}
            onClick={() => {
              void signOutAction()
            }}
          >
            <LogOut size={16} aria-hidden="true" />
            <span>Đăng xuất</span>
          </button>
        </div>
      </div>
    </div>
  )
}

interface HelpModalProps {
  open: boolean
  onClose: () => void
}

export const HelpModal: React.FC<HelpModalProps> = ({ open, onClose }) => {
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const raf = window.requestAnimationFrame(() => closeRef.current?.focus())
    return () => window.cancelAnimationFrame(raf)
  }, [open])

  if (!open) return null

  return (
    <div
      className={styles.modalBackdrop}
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className={`${styles.modalPanel} ${styles.helpPanel}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ws-help-title"
        data-testid="help-dialog"
      >
        <div className={styles.panelHeading}>
          <div>
            <div className={styles.panelEyebrow}>LÀM QUEN VỚI WORKSPACE</div>
            <h2 id="ws-help-title">Theo nhịp của anh.</h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            className={styles.modalCloseBtn}
            aria-label="Đóng hướng dẫn"
            onClick={onClose}
          >
            <WorkspaceIcon name="x" size={18} />
          </button>
        </div>

        <div className={styles.shortcutRow}>
          <span>Tìm ứng dụng và thao tác</span>
          <span>
            <kbd className={styles.keycap}>Ctrl / ⌘</kbd> <kbd className={styles.keycap}>K</kbd>
          </span>
        </div>

        <div className={styles.shortcutRow}>
          <span>Đóng bảng đang mở</span>
          <kbd className={styles.keycap}>Esc</kbd>
        </div>

        <div className={styles.shortcutRow}>
          <span>Chuyển giữa các nút</span>
          <kbd className={styles.keycap}>Tab</kbd>
        </div>

        <div className={styles.helpTip}>
          <WorkspaceIcon name="panels" size={22} />
          <p>
            Kéo thanh tiêu đề để sắp xếp cửa sổ. Nhấn hai lần để phóng lớn. Nhấn biểu tượng trên dock để quay lại
            ứng dụng.
          </p>
        </div>

        <p className={styles.helpFootnote}>
          Trên điện thoại, mỗi ứng dụng dùng trọn không gian. Ghi chú và tùy chọn giao diện được lưu trong trình duyệt.
        </p>
      </div>
    </div>
  )
}
