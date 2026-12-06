// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { isShowcaseModeEnabled } from '@/lib/flags/showcase-mode'
import type { MenuEntry, Role } from './role-menus'

/**
 * Menu entries the Workspace layer adds on top of Core's `menuFor`: only the showcase Studio (manager, showcase mode on).
 * The rows Core supplies behind its menu switches come only from `menuFor(role, packs, enabledMenuSwitches())`, so no link appears twice.
 * No entry for the data-quality pages: the metric registry runs in shadow (PO decision 2026-12-04, item 11) and no menu links to it.
 */
export function flagMenuEntriesFor(role: Role): MenuEntry[] {
  if (role !== 'manager' || !isShowcaseModeEnabled()) return []
  return [{ label: 'Studio DTI · HPDI · Vitality', href: '/manager/dashboard/dti-hpdi', group: 'Quản trị', icon: 'BarChart3' }]
}
