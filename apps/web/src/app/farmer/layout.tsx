// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import { auth } from '@/auth'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/layout/AppShell'
import type { BadgeStatuses } from '@/components/layout/WorkspaceShell/WorkspaceShell'
import { hasPack } from '@/domain/packs/packs'
import { isWorkspaceDemoEnabled } from '@/lib/workspace-demo'
import { NoHtxNotice } from '@/components/layout/NoHtxNotice'
import { prisma } from '@/infrastructure/db/prisma.client'
import { CoreGatewayClient } from '@/infrastructure/core/core-gateway.client'
import { GatewayNotificationReader } from '@/infrastructure/core/gateway-notification-reader'
import { PrismaHtxProfileRepository } from '@/infrastructure/db/repositories/PrismaHtxProfileRepository'
import { PrismaInstalledAppRepository } from '@/infrastructure/db/repositories/prisma-installed-app-repository'
import { menuFor } from '@/lib/navigation/role-menus'
import { enabledMenuSwitches } from '@/lib/flags/menu-switches'
import { toNavItems } from '@/lib/navigation/nav-items'
import { redirectIfPackMissing } from '@/lib/navigation/pack-guard'
import { loadAppNavItems } from '@/lib/apps/app-nav'
import { loadAppFeed } from '@/lib/apps/feed-loader'

export default async function FarmerLayout({ children }: { children: React.ReactNode }) {
  const session = await auth()
  if (!session) redirect('/login')
  if (session.user.role !== 'farmer') redirect('/unauthorized')

  const profileRepo = new PrismaHtxProfileRepository(prisma)
  // Without an HTX the pages would only show empty data; the shell stays so sign-out is reachable.
  const htxProfile = session.user.htxCode ? await profileRepo.getProfile(session.user.htxCode) : null
  const packs = htxProfile?.enabledPacks ?? []
  if (htxProfile) redirectIfPackMissing('farmer', packs)

  // Menu counts and the phone under the name. The menu still renders when they cannot be read.
  let phone: string | undefined
  let pendingJournals = 0
  let pendingReports = 0
  let unread = 0
  // Per open-work source: a count the shell may read as zero is 'answered'; a failed or unknown one is 'failed' and never a zero.
  const badgeStatus: BadgeStatuses = {}
  // The journal and diagnosis entries exist in the menu only with the tea pack (menuFor), so only then are their counts a source.
  const teaPack = hasPack(packs, 'tea-core')
  try {
    // No user id: no lookup at all. A missing key in the where clause matches any household, and a count without the user is unknown.
    const userId = session.user.id
    const household = userId
      ? await prisma.household.findFirst({ where: { keycloak_user_id: userId }, select: { id: true, phone: true } })
      : null
    phone = household?.phone
    if (household && userId) {
      const [journals, reports, notifications] = await Promise.all([
        teaPack ? prisma.journalEntry.count({ where: { parcel: { household_id: household.id }, status: 'PENDING_APPROVAL' } }) : 0,
        teaPack ? prisma.diseaseReport.count({ where: { household_id: household.id, status: 'PENDING' } }) : 0,
        // Its own catch: a Hasura hiccup must not blank the other two badges.
        new GatewayNotificationReader(new CoreGatewayClient('farmer')).countUnread(userId)
          .then((count) => ({ count, answered: true }), () => ({ count: 0, answered: false })),
      ])
      pendingJournals = journals
      pendingReports = reports
      unread = notifications.count
      if (teaPack) {
        badgeStatus['/farmer/journal'] = 'answered'
        badgeStatus['/farmer/diagnosis'] = 'answered'
      }
      badgeStatus['/farmer/notifications'] = notifications.answered ? 'answered' : 'failed'
    }
  } catch {
    // no counts on this render: every open-work source is unknown
    for (const href of teaPack ? ['/farmer/journal', '/farmer/diagnosis', '/farmer/notifications'] : ['/farmer/notifications']) {
      badgeStatus[href] = 'failed'
    }
  }

  const navItems = [
    ...toNavItems(menuFor('farmer', packs, enabledMenuSwitches()), { '/farmer/journal': pendingJournals, '/farmer/diagnosis': pendingReports, '/farmer/notifications': unread }),
    ...(await loadAppNavItems(new PrismaInstalledAppRepository(), 'farmer', session.user.htxCode ?? null, loadAppFeed)).map((item) => ({ ...item, group: 'Ứng dụng' })),
  ]

  return (
    <AppShell 
      dashboardTitle="Không gian xã viên"
      role="farmer" 
      demo={isWorkspaceDemoEnabled()}
      roles={session.user.roles}
      userId={session.user.id}
      htxCode={session.user.htxCode}
      userName={session.user.name || 'Nông dân'} 
      navItems={navItems}
      badgeStatus={badgeStatus}
      htxName={htxProfile?.name || 'Chưa cập nhật'}
      htxLocation={htxProfile?.address || ''}
      phone={phone}
    >
      {htxProfile ? children : <NoHtxNotice />}
    </AppShell>
  )
}
