// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { createElement } from 'react'
import {
  Activity, AlertTriangle, Award, Banknote, BarChart3, Bell, BookOpen, Boxes, Calendar, CheckSquare, ClipboardCheck, ClipboardList, Compass, FileText, Flame, FlaskConical, FolderOpen,
  Home, Landmark, List, ListChecks, Map, MessageCircle, MessageSquare, Newspaper, NotebookPen, Package, PackageCheck, Receipt, Route, Scale, ShieldCheck, ShoppingCart, Sparkles,
  Sprout, Stethoscope, Store, User, Users, Wallet, Workflow, type LucideIcon,
} from 'lucide-react'
import type { NavItem } from '@/components/layout/Sidebar/Sidebar'
import type { MenuEntry } from './role-menus'

const ICONS: Record<string, LucideIcon> = {
  Activity, AlertTriangle, Award, Banknote, BarChart3, Bell, BookOpen, Boxes, Calendar, CheckSquare, ClipboardCheck, ClipboardList, Compass, FileText, Flame, FlaskConical, FolderOpen,
  Home, Landmark, List, ListChecks, Map, MessageCircle, MessageSquare, Newspaper, NotebookPen, Package, PackageCheck, Receipt, Route, Scale, ShieldCheck, ShoppingCart, Sparkles,
  Sprout, Stethoscope, Store, User, Users, Wallet, Workflow,
}

/** Menu entries as shell items: the icon name becomes an icon, and `badges` (by href) attaches the counts a layout computed. */
export function toNavItems(entries: MenuEntry[], badges: Record<string, number> = {}): NavItem[] {
  return entries.map(({ label, href, group, icon, hidden, pack }) => ({
    label,
    href,
    group,
    hidden,
    pack,
    icon: createElement(ICONS[icon ?? 'Home'], { size: 20 }),
    badge: badges[href] || undefined,
  }))
}
