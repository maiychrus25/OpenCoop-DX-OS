// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

// The CI job "Wave 6 Layout Screens" runs it with the switch on. By hand: It needs a dev server started with DXOS_QUICK_NOTES=true (the switch is read on the
// server) and a database for the session and tenant lookup, so it cannot run on a machine without one. Command:
//   cd apps/web && DXOS_QUICK_NOTES=true npx playwright test tests/e2e/layout/schedule-agenda.spec.ts
// Layout checks on the manager schedule page (the agenda under the harvest calendar) at 390 x 844 and 1440 x 900, light and dark.

import { test, expect } from '@playwright/test'
import { mockSessionCookie } from '../helpers/forged-session'
import { setFullInterfaceScale } from '../helpers/workspace-menu'
import { expectNoOverflow } from '../helpers/app-kit'
import { shootLayout } from '../helpers/layout-shot'

// Due days are computed from the Vietnam day at run time, so the overdue group and the today group exist on any day the spec runs.
const vietnamDayOffset = (days: number) => new Date(Date.now() + days * 86_400_000 + 7 * 3_600_000).toISOString().slice(0, 10)

const tasks = [
  { id: 't-late', title_vi: 'Gọi lại hộ chè Tuyết Mai có tiêu đề rất dài để kiểm tra việc xuống dòng trên màn hình nhỏ', note_vi: null, due_date: vietnamDayOffset(-2), status: 'open', assignee_ref: 'user:manager-user-id', assignee_name: 'Quản lý', source_kind: 'care.handoff', source_session_id: null, conversation_href: null, created_at: '2026-11-30T00:00:00Z', outcome_vi: null, needs_acceptance: false, submitted_at: null, awaiting_acceptance: false, acceptance_degraded: null, no_acceptor: null, priority: null },
  { id: 't-today', title_vi: 'Kiểm tra nương chè khu B', note_vi: null, due_date: vietnamDayOffset(0), status: 'in_progress', assignee_ref: 'user:manager-user-id', assignee_name: 'Quản lý', source_kind: 'disease.inspection', source_session_id: null, conversation_href: null, created_at: '2026-12-02T00:00:00Z', outcome_vi: null, needs_acceptance: true, submitted_at: '2026-12-04T10:00:00Z', awaiting_acceptance: true, acceptance_degraded: null, no_acceptor: null, priority: null },
]

const viewports = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
]

for (const viewport of viewports) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`manager schedule agenda fits at ${viewport.name} ${scheme}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await page.emulateMedia({ colorScheme: scheme })
      await mockSessionCookie(page, 'manager')

      await page.route('**/api/schedule/harvest*', (r) => r.fulfill({ status: 200, json: { data: [] } }))
      await page.route('**/api/schedule/unscheduled*', (r) => r.fulfill({ status: 200, json: { data: [] } }))
      await page.route('**/api/staff-tasks*', (r) => r.fulfill({ status: 200, json: { tasks } }))
      await page.route('**/api/notifications*', (r) => r.fulfill({ status: 200, json: { data: { notifications: [], unreadCount: 0 } } }))
      await page.route('**/api/notifications/stream*', (r) => r.abort())

      await page.goto('/manager/schedule')
      await setFullInterfaceScale(page)

      const heading = page.getByRole('heading', { name: 'Việc của tôi theo ngày' })
      await expect(heading).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Quá hạn' })).toBeVisible()
      await expect(page.getByText('Gọi lại hộ chè Tuyết Mai', { exact: false })).toBeVisible()
      await shootLayout(page, 'schedule-agenda', 'agenda')
      await expectNoOverflow(page)

      // The scenery is the one fixed ::before layer on the page: found by its computed style, not its class, so CSS-module hashing does not matter.
      // A visibility or hit test cannot see this defect (the layer has pointer-events: none), so the heading's own pixels are compared.
      await heading.scrollIntoViewIfNeeded()
      const sceneryCount = await page.evaluate(() => {
        const hosts = Array.from(document.querySelectorAll('div')).filter((el) => {
          const style = getComputedStyle(el, '::before')
          return style.position === 'fixed' && style.content !== 'none'
        })
        hosts.forEach((el) => el.setAttribute('data-scenery-probe', ''))
        return hosts.length
      })
      // Workspace build: inside the OS shell the scenery is the background of the route frame ([data-workspace-route]:has(.manager)), not a fixed ::before layer
      // (HarvestCalendar.module.css sets content: none there), so the shell has 0 such layers. If a fixed ::before scenery layer appears, this count changes: re-point the check.
      expect.soft(sceneryCount, 'the Workspace shell has no fixed ::before scenery layer (the scenery is the route frame background); if a layer appears, re-point this check').toBe(0)
      const box = await heading.boundingBox()
      expect(box).not.toBeNull()
      if (sceneryCount !== 0) {
        const withScenery = await page.screenshot({ clip: box!, animations: 'disabled' })
        // The layer is recoloured, not hidden: hiding it changes text antialiasing on Linux Chromium (CI run 47402290675), which is unrelated to occlusion.
        await page.addStyleTag({ content: '[data-scenery-probe]::before { background: #ff00ff !important; }' })
        const recolour = await page.evaluate(() => {
          const style = getComputedStyle(document.querySelector('[data-scenery-probe]')!, '::before')
          return { color: style.backgroundColor, image: style.backgroundImage }
        })
        expect(recolour.color).toBe('rgb(255, 0, 255)')
        expect(recolour.image).toBe('none')
        const withRecolour = await page.screenshot({ clip: box!, animations: 'disabled' })
        expect(Buffer.compare(withScenery, withRecolour)).toBe(0)
      }
    })
  }
}
