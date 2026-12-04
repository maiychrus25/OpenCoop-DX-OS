// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { isMetricShadowEnabled } from '@/lib/flags/metric-shadow'
import { isShowcaseModeEnabled } from '@/lib/flags/showcase-mode'
import type { MenuEntry, Role } from './role-menus'

/**
 * Menu entries the Workspace layer adds on top of Core's `menuFor`: the data-quality pair (metric shadow) and the showcase Studio.
 * The rows Core supplies behind its menu switches (notes, care queue, workflow runs, diagnostics, DX journey) come only from
 * `menuFor(role, packs, enabledMenuSwitches())`, so no link appears twice (owner decision of 2026-12-05).
 * Kept separate from `menuFor` so the fixed baseline menus stay unchanged while feature flags are off.
 */
export function flagMenuEntriesFor(role: Role): MenuEntry[] {
  const entries: MenuEntry[] = []
  if (role !== 'manager') return entries

  if (isMetricShadowEnabled()) {
    entries.push({ label: 'Chất lượng dữ liệu', href: '/manager/data-quality', group: 'Quản trị', icon: 'ShieldCheck' })
    entries.push({ label: 'Hàng đợi lỗi dữ liệu', href: '/manager/data-quality/issues', group: 'Quản trị', icon: 'AlertTriangle' })
  }
  if (isShowcaseModeEnabled()) {
    entries.push({ label: 'Studio DTI · HPDI · Vitality', href: '/manager/dashboard/dti-hpdi', group: 'Quản trị', icon: 'BarChart3' })
  }

  return entries
}
