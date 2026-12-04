// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { isAnomalyDrilldownEnabled } from '@/lib/flags/anomaly-drilldown'
import { isCareTicketsEnabled } from '@/lib/flags/care-tickets'
import { isDxJourneyEnabled } from '@/lib/flags/dx-journey'
import { isMetricShadowEnabled } from '@/lib/flags/metric-shadow'
import { isQuickNotesEnabled } from '@/lib/flags/quick-notes'
import { isShowcaseModeEnabled } from '@/lib/flags/showcase-mode'
import { isWorkflowRunsEnabled } from '@/lib/flags/workflow-runs'
import type { MenuEntry, Role } from './role-menus'

/**
 * Runtime-flagged Core OS menu entries (WP06, WP08, WP09, WP10, WP12, WP17, WP18, Showcase Studio).
 * Kept separate from `menuFor` so the fixed baseline menus stay unchanged while feature flags are off.
 */
export function flagMenuEntriesFor(role: Role): MenuEntry[] {
  const entries: MenuEntry[] = []

  if (isQuickNotesEnabled() && (role === 'manager' || role === 'officer' || role === 'accountant')) {
    entries.push({ label: 'Ghi chú nhanh', href: `/${role}/notes`, group: 'Ứng dụng', icon: 'FileText' })
  }
  if (isCareTicketsEnabled() && (role === 'manager' || role === 'officer')) {
    entries.push({ label: 'Phiếu chăm sóc', href: `/${role}/care-queue`, group: 'Ứng dụng', icon: 'ClipboardCheck' })
  }
  if (role !== 'manager') return entries

  if (isWorkflowRunsEnabled()) {
    entries.push({ label: 'Nhật ký thực thi AI', href: '/manager/ai/workflow-runs', group: 'Ứng dụng', icon: 'Workflow' })
  }
  if (isMetricShadowEnabled()) {
    entries.push({ label: 'Chất lượng dữ liệu', href: '/manager/data-quality', group: 'Quản trị', icon: 'ShieldCheck' })
    entries.push({ label: 'Hàng đợi lỗi dữ liệu', href: '/manager/data-quality/issues', group: 'Quản trị', icon: 'AlertTriangle' })
  }
  if (isAnomalyDrilldownEnabled()) {
    entries.push({ label: 'Phân tích chẩn đoán', href: '/manager/diagnostics', group: 'Quản trị', icon: 'Activity' })
  }
  if (isDxJourneyEnabled()) {
    entries.push({ label: 'Hành trình chuyển đổi số', href: '/manager/dx-journey', group: 'Quản trị', icon: 'Compass' })
  }
  if (isShowcaseModeEnabled()) {
    entries.push({ label: 'Studio DTI · HPDI · Vitality', href: '/manager/dashboard/dti-hpdi', group: 'Quản trị', icon: 'BarChart3' })
  }

  return entries
}
