// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { BLOCK_ITEM_LIMIT, isOverdue, orderBlockItems, pickTop, type BlockKey, type HubBlock, type HubItem } from '@/domain/action-hub/action-hub'
import { buildKpiCards, type KpiCard } from '@/domain/action-hub/kpi-cards'
import type { DirectorBoard } from '@/domain/board/views'
import { rowProvenance, type DataProvenance } from '@/domain/shared/data-provenance'
import { isTeaOrUnknown } from '@/domain/packs/tea-scope'
import { seasonOfDay, type StrategyPlan } from '@/domain/agent/strategy'
import { vnDayOf } from '@/application/agent/campaign/vn-day'
import { logger } from '@/lib/logger'
import type { StaffTaskView } from '@/application/agent/staff/StaffTaskService'
import { conversationPath } from '@/application/care/conversation-link'

export type HubRole = 'manager' | 'officer' | 'accountant'

/** Who asks, all of it from the session: nothing here comes from the query string. */
export interface HubCaller {
  userId: string
  role: HubRole
  htxCode: string
  htxProfileId: string
  enabledPacks?: string[]
}

/** An open proposal as the hub needs it: what the caller may do with it, never its payload or amount. */
export interface HubProposal {
  id: string
  titleVi: string
  createdAt: Date
  canDecide: boolean
  /** A money request (two-person flow); an officer never sees one. */
  money: boolean
  /** The caller started it themselves: it waits for a second person. */
  ownRequest: boolean
}

export interface HubCareTicket {
  id: string
  sessionId: string
  openedAt: Date
  ownerUserId: string | null
  level: 'warning' | 'breached'
  /** The ticket's own provenance column; null when it says none. */
  dataStatus: DataProvenance | null
}

/** The readers of the hub. Each is called at most once per request and each answers for the caller's cooperative only. */
export interface ActionHubSources {
  tasks(caller: HubCaller, scope: 'mine' | 'accept'): Promise<StaffTaskView[]>
  proposals(caller: HubCaller): Promise<HubProposal[]>
  /** Open tickets whose SLA is warning or breached. */
  careTickets(caller: HubCaller): Promise<{ tickets: HubCareTicket[]; more: boolean }>
  /** The tea director board: the only tea reader of the hub. */
  board(caller: HubCaller, now: Date): Promise<DirectorBoard>
  /** The adopted strategy plan of a season for the caller's cooperative, or null. Asked at most once per request: for a manager's items, or for an officer's or accountant's own tasks. */
  adoptedPlan(htxCode: string, season: string): Promise<StrategyPlan | null>
  careEnabled(): boolean
  /** A demo installation: all of its content is synthetic. */
  demo(): boolean
}

export interface ActionHub {
  role: HubRole
  asOf: string
  neutral: boolean
  blocks: HubBlock[]
  top: HubItem[]
  kpis: KpiCard[]
}

const notApplicable = (key: BlockKey): HubBlock => ({ key, state: 'not_applicable', items: [], partial: false })

/** The role home read: five blocks, a top three and the KPI cards. Read-only; a block that fails alone is `error` and nothing else changes. */
export class GetActionHubUseCase {
  constructor(private readonly sources: ActionHubSources) {}

  async execute(caller: HubCaller, now: Date): Promise<ActionHub> {
    const neutral = !isTeaOrUnknown(caller.enabledPacks)
    const hasBoard = !neutral && caller.role !== 'officer'
    // One board load serves the alerts and the cards; never started in neutral mode or for a role the board does not show.
    const board = hasBoard ? this.sources.board(caller, now).then((b): DirectorBoard | null => b, (error): DirectorBoard | null => { logger.error('Action hub board failed', { error }); return null }) : null
    const asOf = now.toISOString()
    const own = new Set<string>() // ids of the tasks in `tasks_mine` that are assigned to the caller themselves
    const blocks = await Promise.all([
      this.block('tasks_mine', true, async () => {
        const mine = await this.sources.tasks(caller, 'mine')
        for (const t of mine) if (t.assignee_ref === `user:${caller.userId}`) own.add(t.id)
        return { items: mine.map((t) => this.taskItem(caller, t, now, 'mine')) }
      }),
      this.block('tasks_to_accept', caller.role === 'manager', async () => ({ items: (await this.sources.tasks(caller, 'accept')).map((t) => this.taskItem(caller, t, now, 'accept')) })),
      this.block('proposals_to_decide', true, async () => ({ items: this.proposalItems(caller, await this.sources.proposals(caller)) })),
      this.block('care_at_risk', this.sources.careEnabled() && caller.role !== 'accountant', async () => {
        const { tickets, more } = await this.sources.careTickets(caller)
        return { items: this.careItems(caller, tickets), more }
      }),
      this.boardBlock(board, hasBoard),
    ])
    const loaded = board ? await board : null
    const named = await this.withGoalNames(caller, blocks, now, own)
    return { role: caller.role, asOf, neutral, blocks: named, top: pickTop(named), kpis: neutral ? [] : buildKpiCards(caller.role, loaded, asOf, this.sources.demo()) }
  }

  /**
   * Goal names are plan content: a manager gets them on every item; an officer or accountant only on a task assigned to themselves
   * (Product Owner, 2026-12-05, question 28). At most one plan read, skipped when no eligible item has a key; a failed read leaves every name null and changes nothing else.
   */
  private async withGoalNames(caller: HubCaller, blocks: HubBlock[], now: Date, own: Set<string>): Promise<HubBlock[]> {
    const eligible = (b: HubBlock, i: HubItem): boolean => caller.role === 'manager' || (b.key === 'tasks_mine' && i.kind === 'task' && own.has(i.id))
    if (!blocks.some((b) => b.items.some((i) => i.goalKey && eligible(b, i)))) return blocks
    let labels: Map<string, string>
    try {
      const plan = await this.sources.adoptedPlan(caller.htxCode, seasonOfDay(vnDayOf(now)))
      labels = new Map((plan?.goals ?? []).map((g) => [g.key, g.label_vi]))
    } catch (error) {
      logger.error('Action hub goal names failed', { error })
      return blocks
    }
    return blocks.map((b) => ({ ...b, items: b.items.map((i) => ({ ...i, goalLabelVi: (i.goalKey && eligible(b, i) && labels.get(i.goalKey)) || null })) }))
  }

  private async block(key: BlockKey, applies: boolean, load: () => Promise<{ items: HubItem[]; more?: boolean }>): Promise<HubBlock> {
    if (!applies) return notApplicable(key)
    try {
      const { items: all, more } = await load()
      const items = orderBlockItems(key, all).slice(0, BLOCK_ITEM_LIMIT)
      return { key, state: items.length > 0 ? 'ok' : 'empty', items, partial: all.length > BLOCK_ITEM_LIMIT || more === true }
    } catch (error) {
      // No error text reaches the client: only the log has it.
      logger.error(`Action hub block ${key} failed`, { error })
      return { key, state: 'error', items: [], partial: false }
    }
  }

  private async boardBlock(board: Promise<DirectorBoard | null> | null, hasBoard: boolean): Promise<HubBlock> {
    if (!hasBoard || !board) return notApplicable('board_alerts')
    const loaded = await board
    // The use case of the board already makes a failed alert block null; here that is an error, not "no alerts".
    if (!loaded || loaded.alerts === null) return { key: 'board_alerts', state: 'error', items: [], partial: false }
    const items: HubItem[] = loaded.alerts.map((a) => ({
      id: `alert:${a.kind}`, kind: 'board_alert', titleVi: a.message, dueDate: null, overdue: false, ownerVi: null, goalKey: null, goalLabelVi: null,
      href: a.href, action: 'open_record', dataStatus: this.sources.demo() ? 'synthetic' : 'real', createdAt: null,
    }))
    return { key: 'board_alerts', state: items.length > 0 ? 'ok' : 'empty', items: orderBlockItems('board_alerts', items).slice(0, BLOCK_ITEM_LIMIT), partial: items.length > BLOCK_ITEM_LIMIT }
  }

  private taskItem(caller: HubCaller, t: StaffTaskView, now: Date, scope: 'mine' | 'accept'): HubItem {
    const action = scope === 'accept' ? 'accept_task' : t.awaiting_acceptance ? 'wait_for_acceptance' : t.status === 'open' ? 'start_task' : t.needs_acceptance ? 'submit_task' : 'complete_task'
    return {
      id: t.id, kind: 'task', titleVi: t.title_vi, dueDate: t.due_date, overdue: isOverdue(t.due_date, now), ownerVi: t.assignee_name || null, goalKey: t.goal_key, goalLabelVi: null,
      href: t.subject_href ?? t.conversation_href ?? `/${caller.role}/tasks`, action, dataStatus: rowProvenance(this.sources.demo(), t.data_status), createdAt: t.created_at,
    }
  }

  private proposalItems(caller: HubCaller, proposals: HubProposal[]): HubItem[] {
    return proposals
      // An officer never meets money. An accountant also sees their own money requests that wait for the second person; nobody else's undecidable proposal is listed.
      .filter((p) => !(caller.role === 'officer' && p.money))
      .filter((p) => p.canDecide || (caller.role === 'accountant' && p.money && p.ownRequest))
      .map((p) => ({
        id: p.id, kind: 'proposal' as const, titleVi: p.titleVi, dueDate: null, overdue: false, ownerVi: null, goalKey: null, goalLabelVi: null,
        href: `/${caller.role}/ai`, action: p.canDecide ? ('decide_proposal' as const) : ('wait_for_approval' as const), dataStatus: this.sources.demo() ? ('synthetic' as const) : ('real' as const), createdAt: p.createdAt.toISOString(),
      }))
  }

  private careItems(caller: HubCaller, tickets: HubCareTicket[]): HubItem[] {
    // A manager opens any conversation of the cooperative; an officer only their own.
    return tickets
      .filter((t) => caller.role === 'manager' || t.ownerUserId === caller.userId)
      .map((t) => ({
        id: t.id, kind: 'care_ticket' as const, titleVi: t.level === 'breached' ? 'Phiếu chăm sóc khách đã quá hạn xử lý' : 'Phiếu chăm sóc khách sắp quá hạn xử lý',
        dueDate: null, overdue: t.level === 'breached', ownerVi: null, goalKey: null, goalLabelVi: null, href: conversationPath(caller.role as 'manager' | 'officer', t.sessionId),
        action: 'open_conversation' as const, dataStatus: rowProvenance(this.sources.demo(), t.dataStatus), createdAt: t.openedAt.toISOString(),
      }))
  }
}
