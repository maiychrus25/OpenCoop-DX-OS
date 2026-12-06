/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ChatbotUseCase } from '@/application/chatbot/ChatbotUseCase'

const create = jest.fn()
jest.mock('openai', () => ({
  __esModule: true,
  default: class {
    static APIError = class extends Error {}
    chat = { completions: { create: (...a: unknown[]) => create(...a) } }
  },
}))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), info: jest.fn() } }))

const env = { ...process.env }
beforeEach(() => {
  jest.clearAllMocks()
  process.env = { ...env, CORE_GATEWAY_URL: 'http://gateway:9081' }
  delete process.env.GROQ_API_KEY
  delete process.env.DXOS_EXTERNAL_LLM
  create.mockResolvedValue((async function* () { yield { choices: [{ delta: { content: 'Giá hôm nay ổn định.' } }] } })())
})
afterAll(() => { process.env = env })

const MARKET_TEXT = 'Tôi không có dữ liệu cập nhật cho câu hỏi này.'
const TECHNICAL_TEXT = 'Tài liệu kỹ thuật hiện tại không đề cập đến vấn đề này.'
const token = async () => 'tok-1'
const lines = async (stream: ReadableStream) => (await new Response(stream).text()).trim().split('\n').map(l => JSON.parse(l))
const emptyMarket = { getRecentMarketData: jest.fn().mockResolvedValue([]), getLatestFxRate: jest.fn().mockResolvedValue(null) }
const row = { id: 'r', source: 'COMTRADE', commodity: 'Tea', metric: 'Giá', value: 1, unit: 'VND/kg', period: '2026-11-10', fetched_at: new Date() }
const emptyDocs = { listDocuments: jest.fn().mockResolvedValue([]), getDocumentContent: jest.fn() }
const history = () => ({ persistMessage: jest.fn().mockResolvedValue(undefined), getHistory: jest.fn() })

describe('the assistant abstains without retrieved context', () => {
  test('market with no rows and no exchange rate: no model call, the fixed text, no source, the reply stored', async () => {
    const chatHistory = history()
    const useCase = new ChatbotUseCase(undefined, chatHistory as never, emptyMarket as never, token)
    const out = await lines(await useCase.execute('giá chè?', [], 'u1', 's1', 'market'))
    expect(create).not.toHaveBeenCalled()
    expect(out).toEqual([{ text: MARKET_TEXT }, { done: true, sources: [], model: 'qwen2.5:0.5b' }])
    expect(chatHistory.persistMessage).toHaveBeenLastCalledWith('s1', 'u1', 'assistant', MARKET_TEXT, 'market', [])
  })

  test('technical with no matching passage: no model call, the fixed text, no source, the reply stored', async () => {
    const chatHistory = history()
    const useCase = new ChatbotUseCase(emptyDocs as never, chatHistory as never, undefined, token, 'TC')
    const out = await lines(await useCase.execute('cách ly thuốc?', [], 'u1', 's1', 'technical'))
    expect(create).not.toHaveBeenCalled()
    expect(out).toEqual([{ text: TECHNICAL_TEXT }, { done: true, sources: [], model: 'qwen2.5:0.5b' }])
    expect(chatHistory.persistMessage).toHaveBeenLastCalledWith('s1', 'u1', 'assistant', TECHNICAL_TEXT, 'technical', [])
  })

  test('a retrieval that throws is "unavailable", not "no data", and the model is not called', async () => {
    const broken = { getRecentMarketData: jest.fn().mockRejectedValue(new Error('db down')), getLatestFxRate: jest.fn() }
    const chatHistory = history()
    const useCase = new ChatbotUseCase(undefined, chatHistory as never, broken as never, token)
    const out = await lines(await useCase.execute('giá chè?', [], 'u1', 's1', 'market'))
    expect(create).not.toHaveBeenCalled()
    expect(out).toEqual([{ error: true, message: 'Chưa đọc được dữ liệu, vui lòng thử lại sau.' }])
    expect(chatHistory.persistMessage).toHaveBeenCalledTimes(1) // the user message only
  })

  test('technical without a document store is a retrieval failure, not "no data"', async () => {
    const out = await lines(await new ChatbotUseCase(undefined, undefined, undefined, token, 'TC').execute('hi', [], undefined, undefined, 'technical'))
    expect(create).not.toHaveBeenCalled()
    expect(out).toEqual([{ error: true, message: 'Chưa đọc được dữ liệu, vui lòng thử lại sau.' }])
  })

  test('with context the model is called once and an answer that cites nothing gets no made-up source', async () => {
    const market = { getRecentMarketData: jest.fn().mockResolvedValue([row]), getLatestFxRate: jest.fn().mockResolvedValue(null) }
    const out = await lines(await new ChatbotUseCase(undefined, undefined, market as never, token).execute('giá chè?', [], undefined, undefined, 'market'))
    expect(create).toHaveBeenCalledTimes(1)
    expect(out[out.length - 1]).toEqual({ done: true, sources: [], model: 'qwen2.5:0.5b' })
    expect(JSON.stringify(out)).not.toContain('Dữ liệu hệ thống')
  })
})
