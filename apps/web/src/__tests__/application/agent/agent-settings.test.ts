/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { AgentSettingsUseCase, defaultAgentProvider } from '@/application/agent/agent-settings'
import type { AgentSettingsRepository } from '@/domain/agent/ports/AgentSettingsRepository'

const mockReadMonthlyBudget = jest.fn()

jest.mock('@/application/agent/agent-budget', () => ({
  readMonthlyBudget: (...args: unknown[]) => mockReadMonthlyBudget(...args),
}))

describe('defaultAgentProvider', () => {
  it('picks configured external provider only when reported available by dxos-agent', () => {
    expect(defaultAgentProvider(['ollama', 'anthropic'], 'anthropic')).toBe('anthropic')
    expect(defaultAgentProvider(['ollama'], 'anthropic')).toBe('ollama')
    expect(defaultAgentProvider(['ollama', 'anthropic'], undefined)).toBe('ollama')
    expect(defaultAgentProvider(['ollama', 'openai'], 'openai')).toBe('openai')
    expect(defaultAgentProvider(['ollama', 'anthropic'], 'unknown-provider')).toBe('ollama')
  })
})

describe('AgentSettingsUseCase.read', () => {
  const prevProvider = process.env.DXOS_AGENT_PROVIDER

  beforeEach(() => {
    jest.clearAllMocks()
    mockReadMonthlyBudget.mockResolvedValue({
      limit: null,
      spent: 1.25,
      month: '2026-12',
      reserved: 0,
      level: 'unconfigured',
    })
  })

  afterEach(() => {
    if (prevProvider === undefined) delete process.env.DXOS_AGENT_PROVIDER
    else process.env.DXOS_AGENT_PROVIDER = prevProvider
  })

  it('uses DXOS_AGENT_PROVIDER for unconfigured agents while preserving explicit saved choices and unlimited budget', async () => {
    process.env.DXOS_AGENT_PROVIDER = 'anthropic'
    const repo: AgentSettingsRepository = {
      load: jest.fn().mockResolvedValue({
        agents: {
          digest: { enabled: true, provider: 'ollama', model: null, thresholds: {}, schedule: '07:00' },
        },
        crossCheckThresholds: null,
      }),
      availableProviders: jest.fn().mockResolvedValue(['ollama', 'anthropic']),
      save: jest.fn(),
      upsertThresholds: jest.fn(),
      findForEvidence: jest.fn(),
      applyKeys: jest.fn(),
    }

    const view = await new AgentSettingsUseCase(repo).read('ST', new Date('2026-12-01T00:00:00Z'))

    expect(view.agents.assistant.provider).toBe('anthropic')
    expect(view.agents.digest.provider).toBe('ollama')
    expect(view.budget).toEqual({
      monthly_limit_usd: null,
      spent_usd: 1.25,
      month: '2026-12',
      exhausted: false,
    })
  })

  it('falls back to ollama when DXOS_AGENT_PROVIDER is set but not yet in availableProviders', async () => {
    process.env.DXOS_AGENT_PROVIDER = 'anthropic'
    const repo: AgentSettingsRepository = {
      load: jest.fn().mockResolvedValue({ agents: {}, crossCheckThresholds: null }),
      availableProviders: jest.fn().mockResolvedValue(['ollama']),
      save: jest.fn(),
      upsertThresholds: jest.fn(),
      findForEvidence: jest.fn(),
      applyKeys: jest.fn(),
    }

    const view = await new AgentSettingsUseCase(repo).read('ST', new Date('2026-12-01T00:00:00Z'))
    expect(view.agents.assistant.provider).toBe('ollama')
  })

  // Red when: `exhausted` for the agent is computed from level === 'exhausted' only, so an unreadable budget lets paid calls through.
  it('unknown_error and exhausted both say exhausted to the agent', async () => {
    const repo = { load: jest.fn().mockResolvedValue({ agents: {}, crossCheckThresholds: null }), availableProviders: jest.fn().mockResolvedValue(['ollama']) } as unknown as AgentSettingsRepository
    for (const [level, expected] of [['unknown_error', true], ['exhausted', true], ['unconfigured', false], ['ok', false], ['warn', false]] as const) {
      mockReadMonthlyBudget.mockResolvedValueOnce({ limit: 10, spent: 1, reserved: 0, month: '2026-12', level })
      const view = await new AgentSettingsUseCase(repo).read('ST', new Date('2026-12-01T00:00:00Z'))
      expect(view.budget.exhausted).toBe(expected)
    }
  })

  // WP19-03 N14: the settings read never invents a budget. When the spend cannot be read it throws, so the settings route fails and the
  // agent treats the budget as exhausted (platform/agent/tests/test_external_providers.py, fetch_settings fails closed).
  it('a budget read that fails fails the read instead of answering an open budget', async () => {
    mockReadMonthlyBudget.mockRejectedValueOnce(new Error('database unavailable'))
    const repo: AgentSettingsRepository = {
      load: jest.fn().mockResolvedValue({ agents: {}, crossCheckThresholds: null }),
      availableProviders: jest.fn().mockResolvedValue(['ollama']),
      save: jest.fn(),
      upsertThresholds: jest.fn(),
      findForEvidence: jest.fn(),
      applyKeys: jest.fn(),
    }
    await expect(new AgentSettingsUseCase(repo).read('ST', new Date('2026-12-01T00:00:00Z'))).rejects.toThrow('database unavailable')
    // The twin: the same read with a readable budget answers.
    await expect(new AgentSettingsUseCase(repo).read('ST', new Date('2026-12-01T00:00:00Z'))).resolves.toMatchObject({ budget: { exhausted: false } })
  })
})
