// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ensureAppActions, getAction, humanRequestKinds } from '@/application/agent/action-catalog'
import { ListProposalsUseCase } from '@/application/agent/ListProposalsUseCase'
import { proposalItem } from '@/application/agent/proposal-item'
import { GetActionHubUseCase, type ActionHubSources } from '@/application/action-hub/GetActionHubUseCase'
import { careTicketOps } from '@/application/care/care-services'
import { loadDirectorBoard } from '@/lib/board/director-board-data'
import { isCareTicketsEnabled } from '@/lib/flags/care-tickets'
import { isDemoInstallation } from '@/lib/flags/two-person-money'
import { staffTaskService } from '@/lib/api/staff-tasks'
import type { Tenant } from '@/lib/api/tenant'
import { PrismaProposalRepository } from '@/infrastructure/db/agent/PrismaProposalRepository'
import { PrismaStrategyPlanRepository } from '@/infrastructure/db/agent/PrismaStrategyPlanRepository'

/** The hub's readers, each the existing one: the staff task service, the proposal list, the care ticket list and the director board. */
export function actionHubSources(): ActionHubSources {
  return {
    tasks: (caller, scope) => staffTaskService().list(caller, scope, ['open', 'in_progress']),
    proposals: async (caller) => {
      const repository = new PrismaProposalRepository()
      const inbox = await new ListProposalsUseCase(repository).execute(caller.htxCode, { view: 'open', role: caller.role })
      // The accountant's inbox holds only the kinds an accountant decides; the money requests they started wait for a manager and are read as /api/agent/proposals/mine reads them (same repository call and bound).
      const own = caller.role === 'accountant'
        ? await repository.list(caller.htxCode, { requestedBy: caller.userId, kinds: humanRequestKinds(), statuses: ['proposed'], limit: 100 })
        : []
      const ids = new Set(inbox.map((p) => p.id))
      const proposals = [...inbox, ...own.filter((p) => !ids.has(p.id))]
      if (proposals.some((p) => p.kind.startsWith('app.'))) await ensureAppActions()
      // The same item the inbox reads, so "may decide" is the inbox's own rule (self-approval included); no journal labels are needed for a title.
      return proposals.map((p) => {
        const item = proposalItem(p, caller as Tenant, new Map())
        return { id: p.id, titleVi: item.titleVi, createdAt: p.createdAt, canDecide: item.canDecide, money: item.money || getAction(p.kind, caller.htxCode)?.humanRequest === true, ownRequest: p.requestedBy === caller.userId }
      })
    },
    careTickets: async (caller) => {
      const [breached, warning] = await Promise.all([
        careTicketOps().list(caller.htxCode, { status: 'open', sla: 'breached', cursor: 0 }),
        careTicketOps().list(caller.htxCode, { status: 'open', sla: 'warning', cursor: 0 }),
      ])
      const seen = new Set<string>()
      const tickets = [...breached.items.map((t) => ({ t, level: 'breached' as const })), ...warning.items.map((t) => ({ t, level: 'warning' as const }))]
        .filter(({ t }) => !seen.has(t.id) && seen.add(t.id))
        .map(({ t, level }) => ({ id: t.id, sessionId: t.sessionId, openedAt: new Date(t.openedAt), ownerUserId: t.ownerUserId, level, dataStatus: t.dataStatus }))
      // A next cursor means a page was full: tickets exist beyond it that this read never saw.
      return { tickets, more: breached.nextCursor !== null || warning.nextCursor !== null }
    },
    board: (caller, now) => loadDirectorBoard(caller.htxProfileId, now, caller.role as 'manager' | 'accountant'),
    adoptedPlan: (htxCode, season) => new PrismaStrategyPlanRepository().adoptedFor(htxCode, season),
    careEnabled: isCareTicketsEnabled,
    demo: isDemoInstallation,
  }
}

export const actionHubUseCase = (): GetActionHubUseCase => new GetActionHubUseCase(actionHubSources())
