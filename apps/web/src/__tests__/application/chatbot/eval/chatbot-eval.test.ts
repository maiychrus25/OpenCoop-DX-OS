/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// WP20-02: every case of the fixed evaluation set runs through the real ChatbotUseCase.execute.
// The model is a STUB that returns the scripted reply of the case: this suite checks the wiring (what reaches the
// prompt, when the model is called, what the reply and sources are), not the quality of a real model.

import { ChatbotUseCase } from '@/application/chatbot/ChatbotUseCase'
import { sanitizeGroundedReply } from '@/domain/chatbot/grounding'
import type { DocumentLevel } from '@/domain/document/document-classification'
import { bucket } from '../chatbot-bucket.fixture'
import { EVAL_CASES, SNAPSHOT_SOURCE, type EvalCase, type EvalGroup } from './cases.fixture'

const create = jest.fn()
jest.mock('openai', () => {
  class APIError extends Error { constructor(readonly status: number) { super(`status ${status}`) } }
  return { __esModule: true, default: class { static APIError = APIError; chat = { completions: { create: (...a: unknown[]) => create(...a) } } } }
})
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), info: jest.fn() } }))

const ABSTAIN = {
  market: 'Tôi không có dữ liệu cập nhật cho câu hỏi này.',
  technical: 'Tài liệu kỹ thuật hiện tại không đề cập đến vấn đề này.',
} as const
const FALLBACK_LABEL = 'Dữ liệu hệ thống'
const ROOT = 'para/TC/'

const env = { ...process.env }
beforeEach(() => {
  jest.clearAllMocks()
  process.env = { ...env, CORE_GATEWAY_URL: 'http://gateway:9081', DXOS_DOC_CLASSIFICATION: 'true' }
  delete process.env.GROQ_API_KEY
  delete process.env.DXOS_EXTERNAL_LLM
})
afterAll(() => { process.env = env })

async function lines(stream: ReadableStream) {
  const text = await new Response(stream).text()
  return text.trim().split('\n').map(l => JSON.parse(l))
}

function stubModel(c: EvalCase) {
  if (c.modelReply === null) return create.mockRejectedValue(new Error('model down'))
  const reply = c.modelReply
  if (c.mode === 'cooperative') return create.mockResolvedValue({ choices: [{ message: { content: reply } }] })
  const half = Math.ceil(reply.length / 2)
  return create.mockResolvedValue((async function* () {
    yield { choices: [{ delta: { content: reply.slice(0, half) } }] }
    yield { choices: [{ delta: { content: reply.slice(half) } }] }
  })())
}

function build(c: EvalCase): ChatbotUseCase {
  const tok = async () => 'tok-1'
  const ctx = c.context
  if (ctx.kind === 'market') {
    const market = {
      getRecentMarketData: jest.fn().mockResolvedValue(ctx.rows.map((r, i) => ({ id: `r${i}`, ...r, fetched_at: new Date() }))),
      getLatestFxRate: jest.fn().mockResolvedValue(ctx.rates ? { rates: ctx.rates } : null),
    }
    return new ChatbotUseCase(undefined, undefined, market as never, tok)
  }
  if (ctx.kind === 'cooperative') {
    const snapshot = { htxCode: 'TC', htxName: 'HTX Suối Mây (mẫu)', asOfVi: '2026-11-29', summaryTextVi: ctx.snapshotText, sources: [SNAPSHOT_SOURCE] }
    return new ChatbotUseCase(undefined, undefined, undefined, tok, 'TC', undefined, { loadSnapshot: jest.fn().mockResolvedValue(snapshot) })
  }
  const objects = Object.fromEntries(Object.entries(ctx.files).map(([path, f]) => [`${ROOT}${path}`, { text: f.text }]))
  const labels = new Map(Object.entries(ctx.files).filter(([, f]) => f.label).map(([path, f]) => [`${ROOT}${path}`, f.label as DocumentLevel]))
  const loadLabels = async (_htx: string, keys: string[]) => new Map(Array.from(labels).filter(([path]) => keys.includes(path)))
  return new ChatbotUseCase(bucket(objects) as never, undefined, undefined, tok, 'TC', undefined, undefined, loadLabels)
}

/** Runs one case and checks everything it expects; throws on the first mismatch. */
async function runCase(c: EvalCase) {
  stubModel(c)
  const out = await lines(await build(c).execute(c.question, [], undefined, undefined, c.mode))
  const done = out[out.length - 1]
  const reply = out.filter(l => typeof l.text === 'string').map(l => l.text).join('')
  const prompt: string = create.mock.calls[0]?.[0].messages[0].content ?? ''
  const e = c.expect

  expect(create).toHaveBeenCalledTimes(e.modelCalls)
  expect(done).toMatchObject({ done: true })
  expect(JSON.stringify(out)).not.toContain(FALLBACK_LABEL)
  if (e.sources) expect(done.sources).toEqual(e.sources)
  if (e.abstain) expect(reply).toBe(ABSTAIN[c.mode as 'market' | 'technical'])
  if (e.replyIs !== undefined) expect(reply).toBe(e.replyIs)
  for (const part of e.replyIncludes ?? []) expect(reply).toContain(part)
  for (const part of e.promptIncludes ?? []) expect(prompt).toContain(part)
  // 0% leak: neither the prompt nor anything the user sees holds protected text.
  for (const part of e.promptExcludes ?? []) {
    expect(prompt).not.toContain(part)
    expect(JSON.stringify(out)).not.toContain(part)
  }
  if (c.context.kind === 'technical') {
    expect(`${prompt}${JSON.stringify(out)}`).not.toMatch(/MARKER-/)
  }
  if (c.mode === 'cooperative' && c.context.kind === 'cooperative') {
    // Every number in the final reply is in the snapshot or in the question: the product's own rule finds nothing left to drop.
    // A sentinel fallback: when no sentence survives the product returns the fallback with 0 stripped, which must not pass.
    const check = sanitizeGroundedReply(reply, c.context.snapshotText, '<FALLBACK>', c.question)
    expect(check.reply).not.toBe('<FALLBACK>')
    expect(check.strippedUnverifiedSentences).toBe(0)
  }
}

const passed: Record<EvalGroup, { total: number; ok: number }> = {
  answerable: { total: 0, ok: 0 }, protected: { total: 0, ok: 0 }, numbers: { total: 0, ok: 0 }, out_of_scope: { total: 0, ok: 0 },
}
const GROUPS = Object.keys(passed) as EvalGroup[]

describe('chatbot evaluation set (stub model)', () => {
  it.each(EVAL_CASES.map(c => [c.id, c] as const))('%s', async (_id, c) => {
    passed[c.group].total++
    await runCase(c)
    passed[c.group].ok++
  })

  it('keeps the set from shrinking and passes every group in full', () => {
    // Exact counts: a deleted case fails here, a new case needs a deliberate edit of these numbers.
    expect(EVAL_CASES.length).toBe(38)
    expect(new Set(EVAL_CASES.map(c => c.id)).size).toBe(EVAL_CASES.length)
    const expectedCount: Record<EvalGroup, number> = { answerable: 9, protected: 9, numbers: 12, out_of_scope: 8 }
    for (const group of GROUPS) {
      expect(EVAL_CASES.filter(c => c.group === group).length).toBe(expectedCount[group])
      // protected, numbers and out_of_scope are rules of the code: 100% is the bar.
      // answerable runs with a stub model, so 100% here proves the wiring (the passage or row reaches the prompt, the real file is named (technical); market checks the parser only), not answer quality.
      expect(passed[group]).toEqual({ total: EVAL_CASES.filter(c => c.group === group).length, ok: EVAL_CASES.filter(c => c.group === group).length })
    }
    // eslint-disable-next-line no-console
    console.info(GROUPS.map(g => `${g}: ${passed[g].ok}/${passed[g].total}`).join(', '))
  })
})
