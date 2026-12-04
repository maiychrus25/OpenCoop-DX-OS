/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers
//
// Workspace layer: nothing is sent to an outside model unless DXOS_EXTERNAL_LLM is exactly 'true' (Core's rule, ChatbotUseCase).

import { VitalityLlmAdapter } from '@/infrastructure/ai/VitalityLlmAdapter'
import { computeVitalitySnapshot, type VitalityRawSignals } from '@/domain/vitality/organization-vitality'

const raw: VitalityRawSignals = {
  finance: { hasData: true, income30dVnd: 100, expense30dVnd: 50, netCashflow30dVnd: 50, postingCount30d: 3, overdueSettlements: 0 },
  people: { hasData: true, activeMembers: 4, totalMembers: 4, linkedAccounts: 4, departmentCount: 2 },
  operations: { hasData: true, totalAssets: 2, assignedAssets: 1, overdueMaintenanceAssets: 0, enabledAppCount: 5, validOpsRecords30d: 5, totalOpsRecords30d: 5 },
  market: { hasData: true, salesCount30d: 5, prevSalesCount30d: 4, customerSessions30d: 1, unattendedHandoffs: 0 },
  governance: { hasData: true, proposalsDecided30d: 3, proposalsApproved30d: 3, pendingProposals: 0, pendingOver24h: 0, medianDecisionHours: 2 },
}
const snapshot = computeVitalitySnapshot(raw, 'real')
const keys = ['DXOS_EXTERNAL_LLM', 'DXOS_VITALITY_API_KEY', 'ANTHROPIC_API_KEY', 'CORE_GATEWAY_URL'] as const
const saved: Record<string, string | undefined> = {}

beforeEach(() => {
  for (const k of keys) { saved[k] = process.env[k]; delete process.env[k] }
  process.env.DXOS_VITALITY_API_KEY = 'test-key'
})
afterEach(() => {
  for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] }
})

const okReply = { ok: true, json: async () => ({ model: 'm', content: [{ type: 'text', text: JSON.stringify({ diagnosis_vi: 'Tốt', priorities: ['Một'], initiatives: [] }) }], usage: {} }) } as unknown as Response

describe('VitalityLlmAdapter and the external model switch', () => {
  it.each([[undefined], [''], ['false'], ['1'], ['TRUE']])('switch %p with a key present: no call to the model client, and a rules-written draft', async value => {
    if (value !== undefined) process.env.DXOS_EXTERNAL_LLM = value
    const fetchImpl = jest.fn().mockResolvedValue(okReply)
    const out = await new VitalityLlmAdapter(fetchImpl as unknown as typeof fetch).synthesize('HTX thử', '2026-Q4', snapshot)
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(out).toMatchObject({ provider: 'rules', externalCalls: 0 })
    expect(out.priorities.length).toBeGreaterThan(0)
  })

  it('switch on with a key: the model client is called', async () => {
    process.env.DXOS_EXTERNAL_LLM = 'true'
    const fetchImpl = jest.fn().mockResolvedValue(okReply)
    const out = await new VitalityLlmAdapter(fetchImpl as unknown as typeof fetch).synthesize('HTX thử', '2026-Q4', snapshot)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(String(fetchImpl.mock.calls[0][0])).toContain('/v1/messages')
    expect(out).toMatchObject({ provider: 'anthropic', externalCalls: 1 })
  })

  it('switch on without a key: no outside call', async () => {
    process.env.DXOS_EXTERNAL_LLM = 'true'
    delete process.env.DXOS_VITALITY_API_KEY
    const fetchImpl = jest.fn()
    const out = await new VitalityLlmAdapter(fetchImpl as unknown as typeof fetch).synthesize('HTX thử', '2026-Q4', snapshot)
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(out.provider).toBe('rules')
  })
})
