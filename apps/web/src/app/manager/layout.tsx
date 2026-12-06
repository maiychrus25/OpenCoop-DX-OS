// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import { auth } from '@/auth'
import { redirect } from 'next/navigation'
import { AppShell } from '@/components/layout/AppShell'
import type { BadgeStatuses } from '@/components/layout/WorkspaceShell/WorkspaceShell'
import { isWorkspaceDemoEnabled, isWorkspaceEntitySearchEnabled } from '@/lib/workspace-demo'
import { NoHtxNotice } from '@/components/layout/NoHtxNotice'

import { prisma } from '@/infrastructure/db/prisma.client'
import { PrismaHtxProfileRepository } from '@/infrastructure/db/repositories/PrismaHtxProfileRepository'
import { PrismaProposalRepository } from '@/infrastructure/db/agent/PrismaProposalRepository'
import { PrismaInstalledAppRepository } from '@/infrastructure/db/repositories/prisma-installed-app-repository'
import { menuFor } from '@/lib/navigation/role-menus'
import { flagMenuEntriesFor } from '@/lib/navigation/flag-menus'
import { isShowcaseModeEnabled } from '@/lib/flags/showcase-mode'
import { enabledMenuSwitches } from '@/lib/flags/menu-switches'
import { openTaskBadge } from '@/lib/navigation/open-task-badge'
import { toNavItems } from '@/lib/navigation/nav-items'
import { redirectIfPackMissing } from '@/lib/navigation/pack-guard'
import { loadAppNavItems } from '@/lib/apps/app-nav'
import { loadAppFeed } from '@/lib/apps/feed-loader'

export default async function ManagerLayout({ children }: { children: React.ReactNode }) {
  const session = await auth()
  if (!session) redirect('/login')
  if (session.user.role !== 'manager') redirect('/unauthorized')

  const profileRepo = new PrismaHtxProfileRepository(prisma)
  // Without an HTX the pages would only show empty data; the shell stays so sign-out is reachable.
  const htxProfile = session.user.htxCode ? await profileRepo.getProfile(session.user.htxCode) : null
  const packs = htxProfile?.enabledPacks ?? []
  if (htxProfile) redirectIfPackMissing('manager', packs)

  const openProposals = session.user.htxCode ? await new PrismaProposalRepository().countOpen(session.user.htxCode) : 0

  const openTasks = await openTaskBadge(session.user.htxCode, session.user.id)
  // The shell shows "nothing to do" only when every open-work source answered; a failed or unknown count is never a zero.
  const badgeStatus: BadgeStatuses | undefined = session.user.htxCode && session.user.id
    ? { '/manager/ai': 'answered', '/manager/tasks': openTasks.answered ? 'answered' : 'failed' }
    : undefined

  const navItems = [
    ...toNavItems([...menuFor('manager', packs, enabledMenuSwitches()), ...flagMenuEntriesFor('manager')], { '/manager/ai': openProposals, '/manager/tasks': openTasks.count }),
    ...(await loadAppNavItems(new PrismaInstalledAppRepository(), 'manager', session.user.htxCode ?? null, loadAppFeed)).map((item) => ({ ...item, group: 'Ứng dụng' })),
  ]

  const hpdiPill = isShowcaseModeEnabled()
    ? { label: 'DTI · HPDI · Vitality', href: '/manager/dashboard/dti-hpdi' }
    : undefined

  return (
    <AppShell 
      role="manager"
      demo={isWorkspaceDemoEnabled()}
      entitySearch={isWorkspaceEntitySearchEnabled()}
      hpdiPill={hpdiPill}
      dashboardTitle="Bảng điều hành HTX"
      roles={session.user.roles}
      userId={session.user.id}
      htxCode={session.user.htxCode}
      userName={session.user.name || 'Trưởng HTX'} 
      navItems={navItems}
      badgeStatus={badgeStatus}
      htxName={htxProfile?.name || 'Chưa cập nhật'}
      htxLocation={htxProfile?.address || ''}
    >
      {htxProfile ? children : <NoHtxNotice />}
    </AppShell>
  )
}
