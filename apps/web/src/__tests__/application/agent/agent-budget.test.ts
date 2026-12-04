/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { blocksPaidCalls, isSpendSpike } from '@/domain/agent/budget'
import { alertBudgetThresholds, cooperativeBudgetLevel, readMonthlyBudget } from '@/application/agent/agent-budget'

const loadMock = jest.fn()
const spentMock = jest.fn()
const queueBudgetAlertMock = jest.fn()
const recentSpendMock = jest.fn()
const spikeNotifier: { queueBudgetAlert: jest.Mock; queueSpikeAlert?: jest.Mock } = { queueBudgetAlert: queueBudgetAlertMock }

jest.mock('@/infrastructure/db/agent/PrismaAgentSettingsRepository', () => ({
  PrismaAgentSettingsRepository: jest.fn().mockImplementation(() => ({ load: loadMock })),
}))
jest.mock('@/infrastructure/db/agent/PrismaAgentRunRepository', () => ({
  PrismaAgentRunRepository: jest.fn().mockImplementation(() => ({ spentBetween: spentMock, recentSpend: recentSpendMock })),
}))
jest.mock('@/application/telegram/telegram-services', () => ({
  telegramNotifier: () => spikeNotifier,
}))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }))

// 2026-11-15 in Vietnam, so the month is 2026-11 and starts at 2026-10-31T17:00Z.
const NOW = new Date('2026-11-15T03:00:00.000Z')

describe('Monthly agent budget alerts (C7)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    loadMock.mockResolvedValue({ agents: {}, monthlyLimit: 10 })
  })

  test('under 80% nothing is queued', async () => {
    spentMock.mockResolvedValue({ spent: 7.5, reserved: 0 })
    await alertBudgetThresholds('TC', NOW)
    expect(queueBudgetAlertMock).not.toHaveBeenCalled()
  })

  test('from 80% the 80% warning is queued with the Vietnam month start', async () => {
    spentMock.mockResolvedValue({ spent: 8.2, reserved: 0 })
    await alertBudgetThresholds('TC', NOW)
    expect(queueBudgetAlertMock).toHaveBeenCalledTimes(1)
    expect(queueBudgetAlertMock).toHaveBeenCalledWith(
      'TC', '2026-11', 80, 8.2, 10, new Date('2026-10-31T17:00:00.000Z')
    )
  })

  test('from 100% both warnings are offered; the notifier dedupes each per month', async () => {
    spentMock.mockResolvedValue({ spent: 10.4, reserved: 0 })
    await alertBudgetThresholds('TC', NOW)
    expect(queueBudgetAlertMock.mock.calls.map((call) => call[2])).toEqual([80, 100])
  })

  test('without a monthly budget nothing is checked further', async () => {
    loadMock.mockResolvedValue({ agents: {}, monthlyLimit: null })
    spentMock.mockResolvedValue({ spent: 999, reserved: 0 })
    await alertBudgetThresholds('TC', NOW)
    expect(queueBudgetAlertMock).not.toHaveBeenCalled()
  })

  test('a failure while checking is logged and never thrown to the run', async () => {
    loadMock.mockRejectedValue(new Error('db down'))
    await expect(alertBudgetThresholds('TC', NOW)).resolves.toBeUndefined()
  })

  // Red when: cooperativeBudgetLevel goes back to answering "no problem" ('unconfigured') when the budget cannot be read.
  test('unknown_error on a database error', async () => {
    loadMock.mockRejectedValue(new Error('db down'))
    await expect(cooperativeBudgetLevel('TC')).resolves.toBe('unknown_error')
  })

  // Red when: a cooperative with no limit is given the blocking level, or the two levels are merged.
  test('unconfigured when there is no limit', async () => {
    loadMock.mockResolvedValue({ agents: {}, monthlyLimit: null })
    spentMock.mockResolvedValue({ spent: 999, reserved: 5 })
    await expect(cooperativeBudgetLevel('TC')).resolves.toBe('unconfigured')
  })

  // Red when: the level is computed on spent only, so runs still going do not count against the limit.
  test('a running run counts its reservation and not yet its cost', async () => {
    spentMock.mockResolvedValue({ spent: 7.96, reserved: 0.05 })
    const budget = await readMonthlyBudget('TC', NOW)
    expect(budget).toMatchObject({ spent: 7.96, reserved: 0.05, level: 'warn' })
    spentMock.mockResolvedValue({ spent: 7.96, reserved: 0 })
    expect((await readMonthlyBudget('TC', NOW)).level).toBe('ok')
  })

  // Red when: the alerts are decided on spent plus held, so a 100% message (deduplicated for the month) is queued before spent reaches the limit.
  test('money held by a running run queues the 80% alert and not the 100% one, while paid calls are blocked', async () => {
    spentMock.mockResolvedValue({ spent: 9.96, reserved: 0.05 })
    await alertBudgetThresholds('TC', NOW)
    expect(queueBudgetAlertMock.mock.calls.map((call) => call[2])).toEqual([80])
    const budget = await readMonthlyBudget('TC', NOW)
    expect(budget.level).toBe('exhausted')
    expect(blocksPaidCalls(budget.level)).toBe(true)
  })

  describe('spending spike', () => {
    const queueSpikeAlertMock = jest.fn()
    beforeEach(() => {
      recentSpendMock.mockReset()
      queueSpikeAlertMock.mockReset()
      spikeNotifier.queueSpikeAlert = queueSpikeAlertMock
      spentMock.mockResolvedValue({ spent: 1, reserved: 0 })
    })

    // Red when: the rule is not "last 24 h > 3 x the daily mean of the 7 days before", or a mean of 0 counts as a spike.
    test('more than three times the daily mean of the seven days before is a spike; a mean of 0 is not', () => {
      expect(isSpendSpike(3.01, 7)).toBe(true) // mean 1
      expect(isSpendSpike(3, 7)).toBe(false) // exactly 3 x is not more than 3 x
      expect(isSpendSpike(100, 0)).toBe(false) // a first day of spending
      expect(isSpendSpike(0, 7)).toBe(false)
    })

    // Red when: the alert is decided on a wrong window, goes to the wrong day key, or the mean is not the 7-day total divided by 7.
    test('a spike queues one alert for the Vietnam day of now, with the daily mean', async () => {
      recentSpendMock.mockResolvedValue({ last24h: 4, baseline: 7 })
      await alertBudgetThresholds('TC', NOW)
      expect(queueSpikeAlertMock).toHaveBeenCalledWith('TC', '2026-11-15', 4, 1, new Date('2026-11-14T17:00:00.000Z'))
    })

    // Red when: a run of unknown cost is counted as 0 in the sums, which would lower the mean and invent spikes. The repository leaves it out
    // (SQL filter, proven on Postgres in agent-budget-postgres); here the rule sees only measured figures: no baseline and one measured run is no spike.
    test('with no measured baseline there is no spike, whatever the last day cost', async () => {
      recentSpendMock.mockResolvedValue({ last24h: 9, baseline: 0 })
      await alertBudgetThresholds('TC', NOW)
      expect(queueSpikeAlertMock).not.toHaveBeenCalled()
    })

    // Red when: the spike rule needs a monthly limit, or a failure of the spike read stops the threshold alerts.
    test('the spike runs without a monthly limit and a failure in it never stops the threshold alerts', async () => {
      loadMock.mockResolvedValue({ agents: {}, monthlyLimit: null })
      recentSpendMock.mockResolvedValue({ last24h: 4, baseline: 7 })
      await alertBudgetThresholds('TC', NOW)
      expect(queueSpikeAlertMock).toHaveBeenCalledTimes(1)

      loadMock.mockResolvedValue({ agents: {}, monthlyLimit: 10 })
      spentMock.mockResolvedValue({ spent: 8.2, reserved: 0 })
      recentSpendMock.mockRejectedValue(new Error('db down'))
      await expect(alertBudgetThresholds('TC', NOW)).resolves.toBeUndefined()
      expect(queueBudgetAlertMock).toHaveBeenCalledTimes(1)
    })
  })

  // Red when: the held amount of a finished unknown-cost run is left out of the level, so its money vanishes from the budget.
  test('spent 9.96 with an unknown-cost run held is exhausted at limit 10, and spent stays the measured figure', async () => {
    spentMock.mockResolvedValue({ spent: 9.96, reserved: 0.05 })
    expect(await readMonthlyBudget('TC', NOW)).toMatchObject({ spent: 9.96, reserved: 0.05, level: 'exhausted' })
  })
})
