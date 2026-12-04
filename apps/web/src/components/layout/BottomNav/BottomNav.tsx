// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

'use client'

import * as React from 'react'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import styles from './BottomNav.module.css'
import { NavItem } from '../Sidebar/Sidebar'

export interface BottomNavProps {
  navItems: NavItem[]
}

function isActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false
  if (href === '/') return pathname === '/'
  return pathname === href || pathname.startsWith(`${href}/`)
}

export const BottomNav: React.FC<BottomNavProps> = ({ navItems }) => {
  const pathname = usePathname()
  const shown = navItems.filter((item) => !item.hidden).slice(0, 4)
  // Only the most specific shown item is active, as in the sidebar: /manager/ai/workflow-runs does not also mark Đề xuất AI.
  const activeHref = shown
    .filter((item) => isActive(pathname, item.href))
    .reduce<string | null>((best, item) => (best === null || item.href.length > best.length ? item.href : best), null)

  return (
    <nav className={styles.bottomNav} data-testid="bottom-nav">
      {shown.map((item) => {
        const active = item.href === activeHref
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`${styles.navItem} ${active ? styles.active : ''}`}
            aria-current={active ? 'page' : undefined}
          >
            <span className={styles.icon}>{item.icon}</span>
            <span className={styles.label}>{item.label}</span>
          </Link>
        )
      })}
    </nav>
  )
}
