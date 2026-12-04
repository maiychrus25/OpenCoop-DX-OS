/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { isMoneyStepUpEnabled } from '@/lib/api/recent-auth'

jest.mock('@/auth', () => ({ auth: jest.fn() }))

describe('DXOS_MONEY_STEP_UP', () => {
  afterEach(() => { delete process.env.DXOS_MONEY_STEP_UP })

  it('is off when unset, empty, 0, false, on, yes or a typo', () => {
    expect(isMoneyStepUpEnabled()).toBe(false)
    for (const value of ['', '0', 'false', 'on', 'yes', 'ture', ' ']) {
      process.env.DXOS_MONEY_STEP_UP = value
      expect(isMoneyStepUpEnabled()).toBe(false)
    }
  })

  it('is on only for 1 or true, any case, trimmed (the same reading as DXOS_LABS)', () => {
    for (const value of ['1', 'true', 'TRUE', ' True ']) {
      process.env.DXOS_MONEY_STEP_UP = value
      expect(isMoneyStepUpEnabled()).toBe(true)
    }
  })
})
