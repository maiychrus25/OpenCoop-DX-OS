/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { TelegramNotifier } from '@/application/telegram/TelegramNotifier'

const MONTH_START = new Date('2026-10-31T17:00:00.000Z')

function fakeRepo(alreadyQueued: boolean) {
  return {
    healthRecentlyQueued: jest.fn().mockResolvedValue(alreadyQueued),
    userLinkRecipients: jest.fn().mockResolvedValue([{ chatId: 111 }]),
    enqueue: jest.fn().mockResolvedValue(undefined),
  }
}

describe('TelegramNotifier budget alerts', () => {
  test('queues one health message to the managers for a threshold of the month', async () => {
    const repo = fakeRepo(false)
    const notifier = new TelegramNotifier({ repo: repo as never, proposals: { findById: jest.fn() }, now: () => new Date('2026-11-15T03:00:00.000Z') })

    await notifier.queueBudgetAlert('TC', '2026-11', 80, 8.2, 10, MONTH_START)

    expect(repo.healthRecentlyQueued).toHaveBeenCalledWith('budget:TC:2026-11:80', MONTH_START)
    expect(repo.userLinkRecipients).toHaveBeenCalledWith('TC', ['manager'])
    const rows = repo.enqueue.mock.calls[0][0]
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ htxCode: 'TC', chatId: 111, purpose: 'health', healthKey: 'budget:TC:2026-11:80' })
    expect(rows[0].text).toContain('Đã dùng 8.20 / 10.00 USD trong tháng 2026-11')
  })

  // Red when: a queued threshold alert leaves no audit event, writes it apart from the outbox rows, or carries text instead of numbers and codes.
  test('budget alert is audited once per threshold and month', async () => {
    const repo = fakeRepo(false)
    const notifier = new TelegramNotifier({ repo: repo as never, proposals: { findById: jest.fn() }, now: () => new Date('2026-11-15T03:00:00.000Z') })

    await notifier.queueBudgetAlert('TC', '2026-11', 100, 10.5, 10, MONTH_START)

    expect(repo.enqueue).toHaveBeenCalledTimes(1)
    const [rows, audit] = repo.enqueue.mock.calls[0]
    expect(rows).toHaveLength(1)
    expect(audit).toEqual({
      op: 'agent.budget.alert',
      subject: 'TC',
      details: { htx_code: 'TC', threshold: 100, month: '2026-11', spent: 10.5, limit: 10 },
      since: MONTH_START,
    })

    // The same threshold again in the same month: nothing queued, so no second audit event.
    const again = fakeRepo(true)
    await new TelegramNotifier({ repo: again as never, proposals: { findById: jest.fn() }, now: () => new Date() }).queueBudgetAlert('TC', '2026-11', 100, 10.6, 10, MONTH_START)
    expect(again.enqueue).not.toHaveBeenCalled()
  })

  // Red when: the spike alert is queued more than once per Vietnam day, or under a key that is not per cooperative and day.
  test('spike alert fires once per day', async () => {
    const DAY_START = new Date('2026-11-14T17:00:00.000Z')
    const repo = fakeRepo(false)
    const notifier = new TelegramNotifier({ repo: repo as never, proposals: { findById: jest.fn() }, now: () => new Date('2026-11-15T03:00:00.000Z') })

    await notifier.queueSpikeAlert('TC', '2026-11-15', 4, 0.5, DAY_START)

    expect(repo.healthRecentlyQueued).toHaveBeenCalledWith('budget:TC:2026-11-15:spike', DAY_START)
    const [rows, audit] = repo.enqueue.mock.calls[0]
    expect(rows[0]).toMatchObject({ htxCode: 'TC', purpose: 'health', healthKey: 'budget:TC:2026-11-15:spike' })
    expect(audit).toEqual({
      op: 'agent.budget.alert',
      subject: 'TC',
      details: { htx_code: 'TC', threshold: 'spike', day: '2026-11-15', last_24h_usd: 4, baseline_daily_mean_usd: 0.5, unknown_cost_runs_last_24h: 0, unknown_cost_runs_baseline: 0 },
      since: DAY_START,
    })

    const again = fakeRepo(true)
    await new TelegramNotifier({ repo: again as never, proposals: { findById: jest.fn() }, now: () => new Date() }).queueSpikeAlert('TC', '2026-11-15', 5, 0.5, DAY_START)
    expect(again.enqueue).not.toHaveBeenCalled()
  })

  // Red when: the spike text shows its figure as complete although runs of unknown cost are missing from it, or the audit loses the two counts.
  test('a spike alert says "at least" and names the unknown-cost runs; without any it says neither', async () => {
    const DAY_START = new Date('2026-11-14T17:00:00.000Z')
    const withUnknown = fakeRepo(false)
    await new TelegramNotifier({ repo: withUnknown as never, proposals: { findById: jest.fn() }, now: () => new Date() }).queueSpikeAlert('TC', '2026-11-15', 4, 0.5, DAY_START, { last24h: 2, baseline: 1 })
    const [rows, audit] = withUnknown.enqueue.mock.calls[0]
    expect(rows[0].text).toContain('ít nhất 4.00 USD')
    expect(rows[0].text).toContain('Trong 24 giờ qua đã dùng ít nhất 4.00 USD, hơn 3 lần mức trung bình đo được (0.50 USD/ngày) của 7 ngày trước đó. Có 3 lượt chạy')
    expect(rows[0].text).toContain('Có 3 lượt chạy trả phí chưa biết chi phí (2 trong 24 giờ qua, 1 trong 7 ngày trước đó)')
    expect(audit.details).toMatchObject({ unknown_cost_runs_last_24h: 2, unknown_cost_runs_baseline: 1 })

    const complete = fakeRepo(false)
    await new TelegramNotifier({ repo: complete as never, proposals: { findById: jest.fn() }, now: () => new Date() }).queueSpikeAlert('TC', '2026-11-15', 4, 0.5, DAY_START)
    const text = complete.enqueue.mock.calls[0][0][0].text
    expect(text).toContain('đã dùng 4.00 USD')
    expect(text).not.toContain('ít nhất')
    expect(text).not.toContain('chưa biết chi phí')
  })

  test('a threshold already queued this month is not queued again', async () => {
    const repo = fakeRepo(true)
    const notifier = new TelegramNotifier({ repo: repo as never, proposals: { findById: jest.fn() }, now: () => new Date() })

    await notifier.queueBudgetAlert('TC', '2026-11', 100, 10.5, 10, MONTH_START)

    expect(repo.enqueue).not.toHaveBeenCalled()
  })
})
