// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

// WP09-03 slice K: the proof dialog on a conversation with a live care ticket, at 390 and 1440, light and dark, by keyboard.
// The CI job "Wave 6 Layout Screens" runs it with the switch on. By hand: The switch is read by the close route, which this spec mocks, so it is set for realism:
//   cd apps/web && DXOS_CARE_TICKETS=true npx playwright test tests/e2e/layout/conversation-close-proof.spec.ts --project=chromium
// The API is mocked and the session is forged (tests/e2e/helpers/forged-session.ts); no real Keycloak, no database.

import { test, expect, type Page } from '@playwright/test'
import { expectNoOverflow } from '../helpers/app-kit'
import { shootLayout } from '../helpers/layout-shot'
import { mockSessionCookie } from '../helpers/forged-session'
import { setFullInterfaceScale } from '../helpers/workspace-menu'

const ID = 'a1b2c3d4-0000-4000-8000-000000000001'
const PROOF = 'Đã gọi khách, chốt đơn và gửi hóa đơn'
const NOW = '2026-12-04T03:00:00Z'

const detail = {
  data: {
    session: {
      id: ID, channel: 'web', kind: 'sales', status: 'handed_off', customer_label: 'Khách #a1b2',
      assigned_to: 'manager-user-id', assigned_to_me: true, handed_off_at: NOW, last_message_at: NOW, created_at: NOW,
    },
    messages: [{ id: 1, role: 'user', content: 'Trà ô long còn không?', intent: null, created_at: NOW }],
    summary_parts: null,
    quick_replies: [],
    ticket: {
      id: 't-1', status: 'open', ownerUserId: 'manager-user-id', openedAt: NOW, firstResponseAt: NOW, closeKind: null,
      closedAt: null, resolutionProofVi: null, reopenCount: 0, previousTicketId: null, pausedAt: null,
    },
  },
}

const viewports = [
  { name: 'mobile', size: { width: 390, height: 844 } },
  { name: 'desktop', size: { width: 1440, height: 900 } },
]
const schemes: ('light' | 'dark')[] = ['light', 'dark']

async function openDialog(page: Page, requests: string[]) {
  await page.route(`**/api/agent/conversations/${ID}`, (route) => route.fulfill({ json: detail }))
  await page.route(`**/api/agent/conversations/${ID}/close`, (route) => {
    requests.push(route.request().postData() ?? '')
    return route.fulfill({ json: { data: {} } })
  })
  await page.goto(`/manager/conversations/${ID}`)
  await setFullInterfaceScale(page)
  await expect(page.getByText('Trà ô long còn không?')).toBeVisible()
  await page.getByRole('button', { name: 'Đóng phiên' }).click()
  await expect(page.getByRole('dialog', { name: 'Đóng phiếu chăm sóc' })).toBeVisible()
}

for (const viewport of viewports) {
  for (const scheme of schemes) {
    test.describe(`proof dialog ${viewport.name} ${scheme}`, () => {
      test.use({ viewport: viewport.size, colorScheme: scheme })

      test.beforeEach(async ({ page }) => {
        await mockSessionCookie(page, 'manager')
      })

      test('the dialog fits, has no page overflow and its targets are at least 44 px', async ({ page }) => {
        await openDialog(page, [])
        await shootLayout(page, 'conversation-close-proof', 'dialog')
        await expectNoOverflow(page)
        if (viewport.name === 'mobile') {
          for (const name of ['Hủy', 'Đóng phiếu']) {
            const box = await page.getByRole('button', { name, exact: true }).boundingBox()
            expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
          }
        }
      })

      test('the proof is typed and sent from the keyboard', async ({ page }) => {
        const requests: string[] = []
        await openDialog(page, requests)
        await page.keyboard.type(PROOF)
        await expect(page.getByText(`${PROOF.length}/500`)).toBeVisible()
        await shootLayout(page, 'conversation-close-proof', 'proof-typed')
        await page.getByRole('button', { name: 'Đóng phiếu', exact: true }).focus()
        await page.keyboard.press('Enter')
        await expect(page.getByRole('dialog', { name: 'Đóng phiếu chăm sóc' })).toBeHidden()
        expect(requests).toEqual([JSON.stringify({ resolution_proof_vi: PROOF })])
        await expectNoOverflow(page)
      })
    })
  }
}
