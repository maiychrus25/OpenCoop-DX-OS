// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { INITIATIVE_KINDS, type PlanGoal, type PlanInitiative } from '@/domain/agent/strategy'
import {
  buildDeterministicStrategy,
  type VitalitySnapshot,
} from '@/domain/vitality/organization-vitality'

export interface SynthesizedVitalityStrategy {
  diagnosisVi: string
  goals: PlanGoal[]
  priorities: string[]
  initiatives: PlanInitiative[]
  warnings: string[]
  provider: string
  model: string
  tokensIn: number | null
  tokensOut: number | null
  externalCalls: number
}

export interface VitalityStrategyAdvisor {
  synthesize(
    orgName: string,
    season: string,
    snapshot: VitalitySnapshot,
    gatewayToken?: string | null,
  ): Promise<SynthesizedVitalityStrategy>
}

const SYSTEM_PROMPT = [
  'Bạn là Cố vấn Chiến lược AI cho doanh nghiệp và hợp tác xã trên nền tảng OpenCoop.',
  'Dựa trên điểm sức sống 5 trụ cột (Tài chính, Nhân sự, Vận hành & Tài sản, Khách hàng & Thị trường, Nhịp Quyết định) và các chỉ số mục tiêu tính từ dữ liệu có trạng thái data_status được cung cấp (real = bản ghi quan sát được trong hệ thống của tổ chức trên triển khai production; synthetic = dữ liệu mô phỏng/demo, không phải thực tế; insufficient_evidence = chưa đủ bằng chứng). Không gọi dữ liệu synthetic là dữ liệu thật:',
  '1) Viết 1-2 câu chẩn đoán ngắn gọn (diagnosis_vi) đúng thực trạng sức sống.',
  '2) Đưa ra 3-5 ưu tiên chiến lược (priorities) ngắn gọn, hành động được ngay trong quý.',
  '3) Đưa ra 2-4 sáng kiến cụ thể (initiatives) với kind thuộc ["miniapp","training","partner","expand","outside"].',
  'Trụ cột có status "no_data" chưa có điểm vì thiếu dữ liệu: không suy đoán điểm cho trụ cột đó và không coi là 0.',
  'Nếu có overall_note "Chưa đủ dữ liệu vận hành" thì chưa có điểm tổng: ưu tiên đề xuất thu thập bằng chứng nền tảng, không giả định điểm. Điểm tổng (nếu có) không phải điểm chính thức.',
  'Chỉ dùng số liệu được cung cấp, không bịa thêm số. Trả lời ĐÚNG 1 đối tượng JSON có các khóa: diagnosis_vi, priorities, initiatives.',
].join('\n')

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '').replace(/\/v1$/, '')
}

function stripJsonFence(raw: string): string {
  const trimmed = raw.trim()
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed)
  return match ? match[1].trim() : trimmed
}

function sanitizeJsonDraft(
  rawText: string,
  fallback: ReturnType<typeof buildDeterministicStrategy>,
  defaultDiagnosis: string,
): { diagnosisVi: string; priorities: string[]; initiatives: PlanInitiative[] } | null {
  try {
    const parsed = JSON.parse(stripJsonFence(rawText)) as Record<string, unknown>
    const prioritiesRaw = Array.isArray(parsed.priorities) ? parsed.priorities : []
    const priorities = prioritiesRaw
      .map((item) => (typeof item === 'string' ? item.trim().slice(0, 160) : ''))
      .filter(Boolean)
      .slice(0, 5)
    const initiativesRaw = Array.isArray(parsed.initiatives) ? parsed.initiatives : []
    const initiatives: PlanInitiative[] = []
    for (const item of initiativesRaw) {
      if (!item || typeof item !== 'object') continue
      const obj = item as Record<string, unknown>
      const kind = typeof obj.kind === 'string' ? obj.kind.trim() : ''
      const title = typeof obj.title_vi === 'string' ? obj.title_vi.trim().slice(0, 160) : ''
      if ((INITIATIVE_KINDS as readonly string[]).includes(kind) && title) {
        initiatives.push({ kind: kind as PlanInitiative['kind'], title_vi: title })
      }
      if (initiatives.length >= 5) break
    }
    if (priorities.length === 0 && initiatives.length === 0) return null
    const diagnosisVi =
      typeof parsed.diagnosis_vi === 'string' && parsed.diagnosis_vi.trim()
        ? parsed.diagnosis_vi.trim().slice(0, 400)
        : defaultDiagnosis
    return {
      diagnosisVi,
      priorities: priorities.length ? priorities : fallback.priorities,
      initiatives: initiatives.length ? initiatives : fallback.initiatives,
    }
  } catch {
    return null
  }
}

export class VitalityLlmAdapter implements VitalityStrategyAdvisor {
  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async synthesize(
    orgName: string,
    season: string,
    snapshot: VitalitySnapshot,
    gatewayToken?: string | null,
  ): Promise<SynthesizedVitalityStrategy> {
    const base = buildDeterministicStrategy(snapshot)
    const userPayload = JSON.stringify({
      organization: orgName,
      season,
      // A withheld composite is not sent at all (no null, no 0); a published one is labelled as not official.
      data_status: snapshot.dataStatus,
      ...(snapshot.overallScore !== null
        ? { overall_score: snapshot.overallScore, overall_score_note: 'không phải điểm chính thức' }
        : { overall_note: 'Chưa đủ dữ liệu vận hành' }),
      measured_pillars: `${snapshot.coverage.measuredPillars}/${snapshot.coverage.totalPillars}`,
      vitality_state: snapshot.stateLabelVi,
      pillars: snapshot.pillars.map((p) =>
        // A pillar without a score (no evidence or a failed source) is "no data" with its code, never a score and never 0.
        p.score === null
          ? { name: p.nameVi, status: 'no_data', reason_code: p.reasonCode, reason: p.reasonVi, data_status: p.dataStatus }
          : { name: p.nameVi, score: p.score, status: p.status, basis: p.basisVi, data_status: p.dataStatus },
      ),
      goals: base.goals,
    })

    const apiKey = (process.env.DXOS_VITALITY_API_KEY || process.env.ANTHROPIC_API_KEY || '').trim()
    const rawBase = process.env.ANTHROPIC_BASE_URL || process.env.ANTHROPIC_API_BASE || 'https://api.anthropic.com'
    const anthropicModel = (process.env.DXOS_ANTHROPIC_MODEL || 'claude-haiku-5-5').trim()

    // Core's rule (ChatbotUseCase): nothing goes to an outside model unless DXOS_EXTERNAL_LLM is exactly 'true'.
    if (apiKey && process.env.DXOS_EXTERNAL_LLM === 'true') {
      try {
        const res = await this.fetchImpl(`${normalizeBaseUrl(rawBase)}/v1/messages`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': apiKey,
            Authorization: `Bearer ${apiKey}`,
            'anthropic-version': '2023-06-01',
            'User-Agent': 'OpenCoop-DXOS/1.44',
          },
          body: JSON.stringify({
            model: anthropicModel,
            max_tokens: 900,
            stream: false,
            system: SYSTEM_PROMPT,
            messages: [{ role: 'user', content: userPayload }],
          }),
          signal: AbortSignal.timeout(18_000),
        })
        if (res.ok) {
          const data = (await res.json()) as {
            model?: string
            content?: { type?: string; text?: string }[]
            usage?: { input_tokens?: number; output_tokens?: number }
          }
          const text = (data.content ?? [])
            .map((part) => (part.type === 'text' ? part.text ?? '' : ''))
            .join('\n')
          const clean = sanitizeJsonDraft(text, base, snapshot.diagnosisVi)
          if (clean) {
            return {
              ...clean,
              goals: base.goals,
              warnings: base.warnings,
              provider: 'anthropic',
              model: data.model || anthropicModel,
              tokensIn: data.usage?.input_tokens ?? null,
              tokensOut: data.usage?.output_tokens ?? null,
              externalCalls: 1,
            }
          }
        }
      } catch {
        // Fall through cleanly to local gateway or rules
      }
    }

    const gatewayUrl = (process.env.CORE_GATEWAY_URL || '').trim()
    const ollamaModel = (process.env.OLLAMA_MODEL || 'qwen2.5:0.5b').trim()
    if (gatewayUrl && gatewayToken) {
      try {
        const res = await this.fetchImpl(`${gatewayUrl.replace(/\/+$/, '')}/api/ai/llm/v1/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${gatewayToken}`,
          },
          body: JSON.stringify({
            model: ollamaModel,
            temperature: 0.2,
            messages: [
              { role: 'system', content: SYSTEM_PROMPT },
              { role: 'user', content: userPayload },
            ],
          }),
          signal: AbortSignal.timeout(12_000),
        })
        if (res.ok) {
          const data = (await res.json()) as {
            model?: string
            choices?: { message?: { content?: string } }[]
            usage?: { prompt_tokens?: number; completion_tokens?: number }
          }
          const text = data.choices?.[0]?.message?.content ?? ''
          const clean = sanitizeJsonDraft(text, base, snapshot.diagnosisVi)
          if (clean) {
            return {
              ...clean,
              goals: base.goals,
              warnings: base.warnings,
              provider: 'ollama',
              model: data.model || ollamaModel,
              tokensIn: data.usage?.prompt_tokens ?? null,
              tokensOut: data.usage?.completion_tokens ?? null,
              externalCalls: 0,
            }
          }
        }
      } catch {
        // Fall back to deterministic rules
      }
    }

    return {
      diagnosisVi: snapshot.diagnosisVi,
      goals: base.goals,
      priorities: base.priorities,
      initiatives: base.initiatives,
      warnings: base.warnings,
      provider: 'rules',
      model: 'vitality-rules-v1',
      tokensIn: null,
      tokensOut: null,
      externalCalls: 0,
    }
  }
}
