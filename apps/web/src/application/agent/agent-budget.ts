// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { telegramNotifier } from '@/application/telegram/telegram-services'
import { budgetLevel, isSpendSpike, SPIKE_BASELINE_DAYS, vnDay, vnDayStart, vnMonth, vnMonthBounds, type BudgetLevel } from '@/domain/agent/budget'
import { PrismaAgentRunRepository } from '@/infrastructure/db/agent/PrismaAgentRunRepository'
import { PrismaAgentSettingsRepository } from '@/infrastructure/db/agent/PrismaAgentSettingsRepository'
import { logger } from '@/lib/logger'

export interface MonthlyBudget {
  month: string
  limit: number | null
  spent: number
  /** Held by runs that are still going; counts toward the level, not toward `spent`. */
  reserved: number
  level: BudgetLevel
}

/** The cooperative's spend in the current Vietnam month, against its monthly budget. */
export async function readMonthlyBudget(htxCode: string, now: Date = new Date()): Promise<MonthlyBudget> {
  const month = vnMonth(now)
  const { start, end } = vnMonthBounds(month)
  const snapshot = await new PrismaAgentSettingsRepository().load(htxCode)
  const { spent, reserved } = await new PrismaAgentRunRepository().spentBetween(htxCode, start, end)
  return { month, limit: snapshot.monthlyLimit, spent, reserved, level: budgetLevel(snapshot.monthlyLimit, spent + reserved) }
}

/**
 * Queues the 80% and 100% warnings to the managers once per month, and the spending-spike warning once per Vietnam day. Called after a
 * run reports a cost: a Telegram or database problem is logged and never fails the run. Each queued alert leaves one audit event.
 */
export async function alertBudgetThresholds(htxCode: string, now: Date = new Date()): Promise<void> {
  try {
    const budget = await readMonthlyBudget(htxCode, now)
    if (budget.limit !== null) {
      // The warnings say "đã dùng X" with the spent figure, so they are decided on spent alone: money only held by a running run must not
      // queue a once-a-month 100% alert that the run's real cost may never reach. Blocking paid calls still uses spent plus held.
      const alertLevel = budgetLevel(budget.limit, budget.spent)
      if (alertLevel !== 'ok') {
        const monthStart = vnMonthBounds(budget.month).start
        const notifier = telegramNotifier()
        await notifier.queueBudgetAlert(htxCode, budget.month, 80, budget.spent, budget.limit, monthStart)
        if (alertLevel === 'exhausted') {
          await notifier.queueBudgetAlert(htxCode, budget.month, 100, budget.spent, budget.limit, monthStart)
        }
      }
    }
  } catch (err) {
    logger.error('Agent: could not check the monthly budget', { htxCode, err })
  }
  await alertSpendSpike(htxCode, now)
}

/** The spike rule, apart from the thresholds: it needs no monthly limit and a failure in one never stops the other. */
async function alertSpendSpike(htxCode: string, now: Date): Promise<void> {
  try {
    const { last24h, baseline, baselineDays, unknownLast24h, unknownBaseline } = await new PrismaAgentRunRepository().recentSpend(htxCode, now)
    if (!isSpendSpike(last24h, baseline, baselineDays)) return
    await telegramNotifier().queueSpikeAlert(htxCode, vnDay(now), last24h, baseline / SPIKE_BASELINE_DAYS, vnDayStart(now), {
      last24h: unknownLast24h,
      baseline: unknownBaseline,
    })
  } catch (err) {
    logger.error('Agent: could not check the spending spike', { htxCode, err })
  }
}

/** Banner state for the inbox: a failed lookup is `unknown_error` (blocks paid calls), never "no problem". */
export async function cooperativeBudgetLevel(htxCode: string): Promise<BudgetLevel> {
  try {
    return (await readMonthlyBudget(htxCode)).level
  } catch (err) {
    logger.error('Agent: could not read the monthly budget', { htxCode, err })
    return 'unknown_error'
  }
}
