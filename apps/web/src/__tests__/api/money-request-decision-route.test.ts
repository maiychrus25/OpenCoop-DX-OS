/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { auth } from '@/auth'
import { requireTenant } from '@/lib/api/tenant'
import { requireRecentAuth } from '@/lib/api/recent-auth'
import { decisionUseCase } from '@/application/telegram/telegram-services'
import * as decision from '@/app/api/agent/proposals/[id]/decision/route'

const run = jest.fn()
jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/lib/api/recent-auth', () => ({ requireRecentAuth: jest.fn() }))
jest.mock('@/application/agent/autopilot/manager-activity', () => ({ touchManagerActivity: jest.fn() }))
jest.mock('@/application/telegram/telegram-services', () => ({ decisionUseCase: jest.fn(() => ({ execute: run })), notifyProposalDecided: jest.fn() }))

it('the web decision route wires requireRecentAuth into the decision use case (the step-up of a money approval)', async () => {
  ;(auth as jest.Mock).mockResolvedValue({ user: { id: 'mgr-B', name: 'B' } })
  ;(requireTenant as jest.Mock).mockResolvedValue({ userId: 'mgr-B', role: 'manager', htxCode: 'TC', htxProfileId: 'h' })
  run.mockResolvedValue({ outcome: 'executed', result: {} })
  const res = await decision.POST(new Request('http://x', { method: 'POST', body: JSON.stringify({ decision: 'approve' }) }), { params: Promise.resolve({ id: '00000000-0000-0000-0000-000000000001' }) })
  expect(res.status).toBe(200)
  expect(decisionUseCase).toHaveBeenCalledWith(requireRecentAuth)
})
