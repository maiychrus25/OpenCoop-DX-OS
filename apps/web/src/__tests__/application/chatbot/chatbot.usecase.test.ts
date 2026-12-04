/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ChatbotUseCase } from '@/application/chatbot/ChatbotUseCase'
import { CoreUnauthorizedError } from '@/domain/errors'
import OpenAI from 'openai'

const create = jest.fn()
const ctor = jest.fn()
jest.mock('openai', () => {
  class APIError extends Error {
    constructor(readonly status: number) {
      super(`status ${status}`)
    }
  }
  return {
  __esModule: true,
  default: class {
    static APIError = APIError
    chat = { completions: { create: (...a: unknown[]) => create(...a) } }
    constructor(opts: unknown) {
      ctor(opts)
    }
  },
  }
})

const env = { ...process.env }
beforeEach(() => {
  jest.clearAllMocks()
  process.env = { ...env, CORE_GATEWAY_URL: 'http://gateway:9081' }
  delete process.env.OLLAMA_MODEL
  delete process.env.GROQ_API_KEY
  delete process.env.DXOS_EXTERNAL_LLM
  create.mockResolvedValue((async function* () {})())
})
afterAll(() => {
  process.env = env
})

// A market row, so the model is reached: with no retrieved context the assistant abstains (chatbot-abstain.test.ts).
const market = {
  getRecentMarketData: jest.fn().mockResolvedValue([{ id: 'c', source: 'COMTRADE', commodity: 'Tea', metric: 'Giá', value: 1, unit: 'VND/kg', period: '2026-11-10', fetched_at: new Date() }]),
  getLatestFxRate: jest.fn().mockResolvedValue(null),
} as never

const run = (useCase: ChatbotUseCase) => useCase.execute('hi', [], undefined, undefined, 'market')

describe('ChatbotUseCase client selection', () => {
  test('without a Groq key uses CORE_GATEWAY_URL/api/ai/llm/v1 with the user token as API key and model qwen2.5:0.5b by default', async () => {
    await run(new ChatbotUseCase(undefined, undefined, market, async () => 'tok-1'))

    expect(ctor).toHaveBeenCalledWith({ apiKey: 'tok-1', baseURL: 'http://gateway:9081/api/ai/llm/v1' })
    expect(create.mock.calls[0][0].model).toBe('qwen2.5:0.5b')
  })

  test('OLLAMA_MODEL still overrides the gateway model', async () => {
    process.env.OLLAMA_MODEL = 'other:1b'
    await run(new ChatbotUseCase(undefined, undefined, market, async () => 'tok-1'))
    expect(create.mock.calls[0][0].model).toBe('other:1b')
  })

  test('without a Groq key and without a token fails closed with the token error', async () => {
    const getToken = async () => {
      throw new CoreUnauthorizedError()
    }
    await expect(run(new ChatbotUseCase(undefined, undefined, market, getToken))).rejects.toBeInstanceOf(CoreUnauthorizedError)
    expect(create).not.toHaveBeenCalled()
  })

  test('with a Groq key but the external switch off never builds a Groq client and uses the gateway', async () => {
    process.env.GROQ_API_KEY = 'gsk_real'
    await run(new ChatbotUseCase(undefined, undefined, market, async () => 'tok-1'))

    expect(ctor).toHaveBeenCalledTimes(1)
    expect(ctor).toHaveBeenCalledWith({ apiKey: 'tok-1', baseURL: 'http://gateway:9081/api/ai/llm/v1' })
  })

  test.each(['', '0', 'false', 'yes', '1', 'TRUE', 'True', ' true'])('with a Groq key and DXOS_EXTERNAL_LLM=%j the switch is off', async (value) => {
    process.env.GROQ_API_KEY = 'gsk_real'
    process.env.DXOS_EXTERNAL_LLM = value
    await run(new ChatbotUseCase(undefined, undefined, market, async () => 'tok-1'))
    expect(ctor).toHaveBeenCalledWith({ apiKey: 'tok-1', baseURL: 'http://gateway:9081/api/ai/llm/v1' })
  })

  test('with a Groq key and the external switch on uses Groq and never asks for a token', async () => {
    process.env.GROQ_API_KEY = 'gsk_real'
    process.env.DXOS_EXTERNAL_LLM = 'true'
    const getToken = jest.fn()

    await run(new ChatbotUseCase(undefined, undefined, market, getToken))

    expect(getToken).not.toHaveBeenCalled()
    expect(ctor).toHaveBeenCalledWith({ apiKey: 'gsk_real', baseURL: 'https://api.groq.com/openai/v1' })
    expect(create.mock.calls[0][0].model).toBe('llama-3.1-8b-instant')
  })
})

describe('ChatbotUseCase gateway failures', () => {
  const readAll = async (stream: ReadableStream) => {
    const reader = stream.getReader()
    let out = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return out
      out += new TextDecoder().decode(value)
    }
  }
  const gateway = () => new ChatbotUseCase(undefined, undefined, market, async () => 'tok-1')
  const failWith = (status: number) => create.mockRejectedValue(new (OpenAI as any).APIError(status))

  test('a 401 from the gateway becomes CoreUnauthorizedError', async () => {
    failWith(401)
    await expect(run(gateway())).rejects.toBeInstanceOf(CoreUnauthorizedError)
  })

  test('a 429 from the gateway streams a busy message', async () => {
    failWith(429)
    const out = await readAll(await run(gateway()))
    expect(out).toContain('bận')
    expect(out).not.toContain('không khả dụng')
  })

  test('a 503 from the gateway keeps the unavailable message', async () => {
    failWith(503)
    expect(await readAll(await run(gateway()))).toContain('không khả dụng')
  })

  test('the Groq path keeps the unavailable message even on 401', async () => {
    process.env.GROQ_API_KEY = 'gsk_real'
    process.env.DXOS_EXTERNAL_LLM = 'true'
    failWith(401)
    expect(await readAll(await run(new ChatbotUseCase(undefined, undefined, market)))).toContain('không khả dụng')
  })
})

describe('ChatbotUseCase technical documents', () => {
  const storage = () => ({ listDocuments: jest.fn().mockResolvedValue([]), getDocumentContent: jest.fn() })

  test('reads only the Resources and Areas of the HTX', async () => {
    const documents = storage()
    const useCase = new ChatbotUseCase(documents as never, undefined, undefined, async () => 'tok-1', 'TC')
    await useCase.execute('hi', [], undefined, undefined, 'technical')
    expect(documents.listDocuments.mock.calls.map(c => c[0])).toEqual(['para/TC/Resources/', 'para/TC/Areas/'])
  })

  test('reads no document without an HTX', async () => {
    const documents = storage()
    const useCase = new ChatbotUseCase(documents as never, undefined, undefined, async () => 'tok-1')
    await useCase.execute('hi', [], undefined, undefined, 'technical')
    expect(documents.listDocuments).not.toHaveBeenCalled()
  })
})

describe('ChatbotUseCase market context', () => {
  const row = (source: string) => ({
    id: source, source, commodity: 'Tea', metric: 'Giá chè búp khô', value: 200000, unit: 'VND/kg', period: '2026-11-10', fetched_at: new Date(),
  })
  const market = {
    getRecentMarketData: jest.fn().mockResolvedValue([row('COMTRADE')]),
    getLatestFxRate: jest.fn().mockResolvedValue(null),
  }

  test('lists market rows without a simulated label', async () => {
    await run(new ChatbotUseCase(undefined, undefined, market, async () => 'tok-1'))
    const system: string = create.mock.calls[0][0].messages[0].content

    expect(system).toContain('- [COMTRADE]')
    expect(system).not.toContain('giá mô phỏng')
    expect(system).toContain('--- DỮ LIỆU THỊ TRƯỜNG')
    expect(system).not.toContain('THỰC TẾ')
  })
})
