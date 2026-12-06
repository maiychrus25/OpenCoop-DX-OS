// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { redirect } from 'next/navigation'
import { auth } from '@/auth'
import { AgentBudgetBanner } from '@/components/features/agent/AgentBudgetBanner'
import { AgentNavigation } from '@/components/features/agent/AgentNavigation'
import { AiCommandCenterOverview } from '@/components/features/agent/AiCommandCenterOverview'
import { AutoLane } from '@/components/features/agent/AutoLane'
import { CampaignPanel } from '@/components/features/agent/CampaignPanel'
import { ProposalInbox } from '@/components/features/agent/ProposalInbox'
import { TelegramHealthBanner } from '@/components/features/telegram/TelegramHealthBanner'
import { cooperativeBudgetLevel, readMonthlyBudget } from '@/application/agent/agent-budget'
import { cooperativeHealth } from '@/application/telegram/telegram-services'
import { AGENT_REGISTRY } from '@/domain/agent/agent-registry'
import { PrismaAutopilotRepository } from '@/infrastructure/db/agent/PrismaAutopilotRepository'
import { PrismaProposalRepository } from '@/infrastructure/db/agent/PrismaProposalRepository'
import { requireTenant } from '@/lib/api/tenant'
import { isActionHubEnabled } from '@/lib/flags/action-hub'
import { isCareTicketsEnabled } from '@/lib/flags/care-tickets'
import { isShowcaseModeEnabled } from '@/lib/flags/showcase-mode'
import { isWorkflowRunsEnabled } from '@/lib/flags/workflow-runs'

export default async function ManagerAiInboxPage({ searchParams }: { searchParams?: { proposal?: string } }) {
  const session = await auth()
  if (!session) redirect('/login')
  if (session.user?.role !== 'manager') redirect('/unauthorized')

  const tenant = await requireTenant()
  const commandCenterOn = isActionHubEnabled() || isShowcaseModeEnabled()
  const workflowRunsOn = isWorkflowRunsEnabled()
  const careTicketsOn = isCareTicketsEnabled()

  const [health, budgetLevel, openProposals, autopilotConfig, autopilotPending, monthlyBudget] = await Promise.all([
    cooperativeHealth(tenant.htxCode),
    cooperativeBudgetLevel(tenant.htxCode),
    commandCenterOn ? new PrismaProposalRepository().countOpen(tenant.htxCode).catch(() => 0) : Promise.resolve(0),
    commandCenterOn ? new PrismaAutopilotRepository().get(tenant.htxCode).catch(() => null) : Promise.resolve(null),
    commandCenterOn ? new PrismaAutopilotRepository().countPending(tenant.htxCode).catch(() => 0) : Promise.resolve(0),
    commandCenterOn ? readMonthlyBudget(tenant.htxCode).catch(() => null) : Promise.resolve(null),
  ])

  return (
    <div className="space-y-4">
      <AgentNavigation
        role="manager"
        active="inbox"
        showWorkflowRuns={workflowRunsOn}
        showCareQueue={careTicketsOn}
      />
      <TelegramHealthBanner {...health} />
      <AgentBudgetBanner level={budgetLevel} />
      {commandCenterOn && (
        <AiCommandCenterOverview
          openProposals={openProposals}
          autopilotEnabled={autopilotConfig?.enabled ?? false}
          autopilotDailyCap={autopilotConfig?.dailyCap ?? 0}
          autopilotUnlockedCount={autopilotConfig?.unlockedKinds.length ?? 0}
          autopilotPendingCount={autopilotPending}
          autopilotStopReason={autopilotConfig?.stopReason ?? null}
          monthlyBudget={monthlyBudget}
          agents={AGENT_REGISTRY}
          workflowRunsHref={workflowRunsOn ? '/manager/ai/workflow-runs' : undefined}
          careQueueHref={careTicketsOn ? '/manager/care-queue' : undefined}
        />
      )}
      <CampaignPanel />
      <ProposalInbox
        role="manager"
        focusId={typeof searchParams?.proposal === 'string' ? searchParams.proposal : undefined}
        autoLane={<AutoLane role="manager" />}
      />
    </div>
  )
}
