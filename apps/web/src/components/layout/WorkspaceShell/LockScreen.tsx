// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useEffect, useRef, useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { AlertCircle, Lock, Moon, ShieldCheck, SlidersHorizontal, Sun, Unlock } from 'lucide-react'
import {
  applyPalette,
  applyTheme,
  type PaletteChoice,
  type ThemeChoice,
} from '@/components/ui/ThemeToggle/theme'
import { formatVietnamShortDate, formatVietnamTime, type WallpaperChoice } from './workspace-prefs'
import styles from './LockScreen.module.css'

export interface LockScreenProps {
  open: boolean
  userName: string
  userId?: string
  role?: string
  htxCode?: string | null
  roleLabel: string
  htxName?: string
  palette: PaletteChoice
  theme: ThemeChoice
  wallpaper: WallpaperChoice
  reducedMotion: boolean
  onPaletteChange: (choice: PaletteChoice) => void
  onThemeChange: (choice: ThemeChoice) => void
  onUnlock: () => void
}

function getDisplayFirstName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean)
  return parts[parts.length - 1] || 'anh'
}

export const LockScreen: React.FC<LockScreenProps> = ({
  open,
  userName,
  userId,
  role,
  htxCode,
  roleLabel,
  htxName,
  palette,
  theme,
  wallpaper,
  reducedMotion,
  onPaletteChange,
  onThemeChange,
  onUnlock,
}) => {
  const containerRef = useRef<HTMLDivElement>(null)
  const unlockBtnRef = useRef<HTMLButtonElement>(null)
  const [now, setNow] = useState<Date>(() => new Date())
  const [verifying, setVerifying] = useState(false)
  const [sessionChanged, setSessionChanged] = useState(false)
  const [sessionError, setSessionError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setSessionError(null)
    setSessionChanged(false)
    setNow(new Date())
    const timer = window.setInterval(() => setNow(new Date()), 15_000)
    const raf = window.requestAnimationFrame(() => unlockBtnRef.current?.focus())
    return () => {
      window.clearInterval(timer)
      window.cancelAnimationFrame(raf)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      if (event.key !== 'Tab' || !containerRef.current) return
      const focusable = Array.from(
        containerRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        ),
      )
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [open])

  if (!open) return null

  const initial = userName.trim().charAt(0).toUpperCase() || 'U'
  const firstName = getDisplayFirstName(userName)
  // Same neutral label the role layouts use for a cooperative without a profile; never a sample cooperative name.
  const htxDisplay = htxName?.trim() || 'Chưa cập nhật'

  const handleContinue = async () => {
    setVerifying(true)
    setSessionError(null)
    try {
      const response = await fetch('/api/auth/session', {
        cache: 'no-store',
        credentials: 'same-origin',
      })
      if (!response.ok) {
        window.location.assign('/login')
        return
      }
      const payload = (await response.json()) as { user?: { id?: string; role?: string; htxCode?: string | null } } | null
      if (!payload || !payload.user) {
        window.location.assign('/login')
        return
      }
      const user = payload.user
      if (userId && (user.id !== userId || user.role !== role || (user.htxCode ?? null) !== (htxCode ?? null))) {
        setSessionChanged(true)
        setSessionError('Tài khoản, vai trò hoặc HTX đã thay đổi. Mở lại Workspace để tiếp tục.')
        return
      }
      if (window.location.hash === '#lock') {
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`)
      }
      onUnlock()
    } catch {
      setSessionError('Không kiểm tra được phiên làm việc với máy chủ.')
    } finally {
      setVerifying(false)
    }
  }

  const nextPalette: PaletteChoice = palette === 'graphite' ? 'emerald' : 'graphite'
  const nextTheme: ThemeChoice = theme === 'dark' ? 'light' : 'dark'

  return (
    <div
      ref={containerRef}
      className={styles.lockScreen}
      role="dialog"
      aria-modal="true"
      aria-labelledby="lock-screen-title"
      data-palette={palette}
      data-theme={theme}
      data-wallpaper={wallpaper}
      data-reduced-motion={reducedMotion ? 'true' : undefined}
      data-testid="lock-screen"
    >
      <div className={styles.lockWallpaper} aria-hidden="true" />
      <div className={styles.lockShade} aria-hidden="true" />

      <header className={styles.lockHeader}>
        <div className={styles.lockBrand}>
          <Image
            src={palette === 'graphite' ? '/workspace/mark-slate.svg' : '/workspace/mark.svg'}
            width={40}
            height={40}
            alt="OpenCoop"
            priority
            className={styles.lockBrandMark}
          />
          <div className={styles.lockBrandText}>
            <strong>OpenCoop</strong>
            <small>WORKSPACE</small>
          </div>
        </div>

        <span className={styles.lockStatePill}>
          <Lock size={15} aria-hidden="true" />
          <span>Đã khóa</span>
        </span>
      </header>

      <main className={styles.lockStage}>
        <section className={styles.lockClockBlock} aria-label="Ngày và giờ hiện tại tại Việt Nam">
          <p className={styles.lockDate}>{formatVietnamShortDate(now)}</p>
          <time className={styles.lockClock} dateTime={now.toISOString()}>
            {formatVietnamTime(now)}
          </time>
          <p className={styles.lockClockCaption}>Một khoảng nghỉ. Một khởi đầu mới.</p>
        </section>

        <section className={styles.lockAccount} aria-label="Xác nhận phiên làm việc">
          <span className={styles.lockAvatar} aria-hidden="true">
            {initial}
          </span>
          <h1 id="lock-screen-title" className={styles.lockGreeting}>
            Chào anh, {firstName}.
          </h1>
          <p className={styles.lockMeta}>
            {htxDisplay} · {roleLabel}
          </p>

          {sessionError && (
            <div className={styles.lockError} role="alert">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{sessionError} {sessionChanged && <a href="/">Mở lại Workspace</a>}</span>
            </div>
          )}

          <button
            ref={unlockBtnRef}
            type="button"
            className={styles.lockUnlockBtn}
            onClick={handleContinue}
            disabled={verifying || sessionChanged}
            data-testid="lock-unlock-button"
          >
            <Unlock size={18} aria-hidden="true" />
            <span>{verifying ? 'Đang xác thực…' : 'Tiếp tục làm việc'}</span>
          </button>

          <p className={styles.lockHint}>
            <kbd className={styles.lockKbd}>Tab</kbd> di chuyển ·{' '}
            <kbd className={styles.lockKbd}>Enter</kbd> xác nhận
          </p>
        </section>
      </main>

      <footer className={styles.lockFooter}>
        <span className={styles.lockFooterNote}>
          <ShieldCheck size={16} aria-hidden="true" />
          <span>Xác thực phiên máy chủ khi tiếp tục làm việc ·</span>
          <Link href="/login" className={styles.lockSwitchAccount}>
            Tài khoản khác
          </Link>
        </span>

        <div className={styles.lockFooterActions}>
          <button
            type="button"
            className={styles.lockPillBtn}
            onClick={() => {
              applyPalette(nextPalette)
              onPaletteChange(nextPalette)
            }}
          >
            <SlidersHorizontal size={18} aria-hidden="true" />
            <span>{palette === 'graphite' ? 'Graphite' : 'Emerald'}</span>
          </button>

          <button
            type="button"
            className={styles.lockPillBtn}
            onClick={() => {
              applyTheme(nextTheme)
              onThemeChange(nextTheme)
            }}
          >
            {theme === 'dark' ? (
              <Moon size={18} aria-hidden="true" />
            ) : (
              <Sun size={18} aria-hidden="true" />
            )}
            <span>{theme === 'dark' ? 'Tối' : 'Sáng'}</span>
          </button>
        </div>
      </footer>
    </div>
  )
}
