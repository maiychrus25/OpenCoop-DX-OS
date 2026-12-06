// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { DataProvenance } from '@/domain/shared/data-provenance'
import { vnDayOf } from '@/domain/shared/local-day'

/** The blocks of the role home, in the order that also breaks ties between items of different blocks. */
export const BLOCK_KEYS = ['tasks_mine', 'tasks_to_accept', 'proposals_to_decide', 'care_at_risk', 'board_alerts'] as const
export type BlockKey = (typeof BLOCK_KEYS)[number]
export type BlockState = 'ok' | 'empty' | 'error' | 'not_applicable'

/** What the screen can offer for an item: each one is an action an existing API already has (or a read-only wait). */
export type HubAction =
  | 'start_task' // POST /api/staff-tasks/[id]/start
  | 'submit_task' // POST /api/staff-tasks/[id]/submit
  | 'complete_task' // POST /api/staff-tasks/[id]/done
  | 'accept_task' // POST /api/staff-tasks/[id]/accept
  | 'decide_proposal' // the decision of an agent proposal
  | 'wait_for_acceptance' // the caller submitted it; someone else accepts
  | 'wait_for_approval' // the caller's own money request; a second person decides
  | 'open_conversation' // the care conversation of a ticket
  | 'open_record' // the page of the record

export interface HubItem {
  id: string
  kind: 'task' | 'proposal' | 'care_ticket' | 'board_alert'
  titleVi: string
  /** `YYYY-MM-DD` (Vietnam day) or null. */
  dueDate: string | null
  overdue: boolean
  ownerVi: string | null
  goalKey: string | null
  /** The name of that goal in the adopted plan of the current season; a manager on every item, an officer or accountant on their own tasks only; null when unknown, unreadable or not allowed. */
  goalLabelVi: string | null
  href: string
  action: HubAction
  dataStatus: DataProvenance
  /** ISO instant the record was created; the third key of the top-three rule. Null when the item has no creation time of its own. */
  createdAt: string | null
}

export interface HubBlock {
  key: BlockKey
  state: BlockState
  items: HubItem[]
  /** True when more items existed than the block lists (cut at the limit, or the reader's own page was full): the list is not the whole truth. */
  partial: boolean
}

export const BLOCK_ITEM_LIMIT = 20
export const TOP_LIMIT = 3

/** A day is overdue when it is before today in Vietnam; the day itself is not late. */
export function isOverdue(dueDate: string | null, now: Date): boolean {
  return dueDate !== null && dueDate.slice(0, 10) < vnDayOf(now)
}

const blockIndex = (key: BlockKey): number => BLOCK_KEYS.indexOf(key)

/**
 * One deterministic order for all blocks: overdue first; then the earliest due date (items with a due date before those without);
 * then, among items without one, the oldest creation (an item with no creation time last); then the block order of BLOCK_KEYS.
 */
export function compareItems(a: { item: HubItem; block: BlockKey }, b: { item: HubItem; block: BlockKey }): number {
  if (a.item.overdue !== b.item.overdue) return a.item.overdue ? -1 : 1
  if (a.item.dueDate !== b.item.dueDate) {
    if (a.item.dueDate === null) return 1
    if (b.item.dueDate === null) return -1
    return a.item.dueDate < b.item.dueDate ? -1 : 1
  }
  if (a.item.createdAt !== b.item.createdAt) {
    if (a.item.createdAt === null) return 1
    if (b.item.createdAt === null) return -1
    return a.item.createdAt < b.item.createdAt ? -1 : 1
  }
  return blockIndex(a.block) - blockIndex(b.block)
}

/** The same order inside one block, so that cutting a block to its limit never drops an item the top three would take. */
export function orderBlockItems(key: BlockKey, items: HubItem[]): HubItem[] {
  return items.map((item) => ({ item, block: key })).sort(compareItems).map((x) => x.item)
}

/** The at most three items of all blocks to look at first, by the one rule above. */
export function pickTop(blocks: readonly HubBlock[]): HubItem[] {
  return blocks
    .flatMap((b) => b.items.map((item) => ({ item, block: b.key })))
    .sort(compareItems)
    .slice(0, TOP_LIMIT)
    .map((x) => x.item)
}
