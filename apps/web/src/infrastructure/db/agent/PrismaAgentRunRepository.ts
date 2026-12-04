// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { Prisma } from '@prisma/client'
import type {
  AgentRunRepository,
  FinishAgentRunInput,
  FinishRunResult,
  PeriodSpend,
  RecentSpend,
  StartAgentRunInput,
} from '@/domain/agent/ports/AgentRunRepository'
import { RESERVATION_TTL_MINUTES, RUN_RESERVE_USD, SPIKE_BASELINE_DAYS } from '@/domain/agent/budget'
import { EXTERNAL_PROVIDERS } from '@/domain/agent/settings'
import { ValidationError } from '@/domain/errors'
import { prisma } from '@/infrastructure/db/prisma.client'

/** Persistence adapter for `platform.agent_runs` scoped by `htx_code`. */
export class PrismaAgentRunRepository implements AgentRunRepository {
  async start(input: StartAgentRunInput): Promise<{ id: string; correlationId: string }> {
    const actor = `agent:${input.agent}`
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('dxos.actor', ${actor}, true)`
      const correlationId = input.correlationId ?? null
      // Only an external provider reserves money; an internal run reserves nothing.
      const reserved = (EXTERNAL_PROVIDERS as readonly string[]).includes(input.provider ?? '') ? RUN_RESERVE_USD : null
      // The cooperative is the token's. A given id is taken only if a run or proposal of the SAME cooperative already carries it:
      // an unknown id and another cooperative's id fail alike, so the answer reveals nothing about other cooperatives.
      const rows = await tx.$queryRaw<{ id: string; correlation_id: string }[]>`
        INSERT INTO platform.agent_runs (
          htx_code, agent, trigger, provider, model, prompt_version, input_hash, correlation_id, profile_version, source_event_id, reserved_usd
        )
        SELECT
          ${input.htxCode}, ${input.agent}, ${input.trigger},
          ${input.provider ?? null}, ${input.model ?? null},
          ${input.promptVersion ?? null}, ${input.inputHash ?? null},
          COALESCE(${correlationId}::uuid, gen_random_uuid()), ${input.profileVersion ?? null}, ${input.sourceEventId ?? null}, ${reserved}::numeric(12,4)
        WHERE ${correlationId}::uuid IS NULL OR (
          EXISTS (SELECT 1 FROM platform.agent_runs WHERE correlation_id = ${correlationId}::uuid AND htx_code = ${input.htxCode})
          OR EXISTS (SELECT 1 FROM platform.agent_proposals WHERE correlation_id = ${correlationId}::uuid AND htx_code = ${input.htxCode})
        )
        RETURNING id::text AS id, correlation_id::text AS correlation_id
      `
      if (rows.length === 0) throw new ValidationError('INVALID_CORRELATION_ID')
      return { id: rows[0].id, correlationId: rows[0].correlation_id }
    })
  }

  async finish(htxCode: string, id: string, input: FinishAgentRunInput): Promise<FinishRunResult> {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('dxos.actor', 'agent-runtime', true)`
      const costDecimal =
        input.costEstimate !== undefined && input.costEstimate !== null
          ? new Prisma.Decimal(input.costEstimate)
          : null
      // Unknown is never 0: a paid call without a cost is `unknown`, and the null stays null.
      const calls = input.externalCalls ?? 0
      // The category explains a run that did not end well; with `ok` it is ignored (stored NULL), never refused.
      const errorCategory = input.status === 'ok' ? null : (input.errorCategory ?? null)
      const costStatus = calls > 0 ? (costDecimal === null ? 'unknown' : 'measured') : 'internal'
      const rows = await tx.$queryRaw<{ id: string; agent: string }[]>`
        UPDATE platform.agent_runs
        SET finished_at = now(),
            status = ${input.status},
            provider = COALESCE(${input.provider ?? null}::text, provider),
            model = COALESCE(${input.model ?? null}::text, model),
            tokens_in = COALESCE(${input.tokensIn ?? null}::integer, tokens_in),
            tokens_out = COALESCE(${input.tokensOut ?? null}::integer, tokens_out),
            cost_estimate = COALESCE(${costDecimal}::numeric(12,4), cost_estimate),
            error = COALESCE(${input.error ?? null}::text, error),
            cost_status = ${costStatus},
            error_category = ${errorCategory}::text
        WHERE id = ${id}::uuid
          AND htx_code = ${htxCode}
          AND status = 'running'
        RETURNING id::text AS id, agent
      `
      if (rows.length === 0) {
        // Nothing was changed: either a repeat of an earlier finish, or not this cooperative's run.
        const known = await tx.$queryRaw<{ id: string }[]>`SELECT id::text AS id FROM platform.agent_runs WHERE id = ${id}::uuid AND htx_code = ${htxCode}`
        return known.length > 0 ? 'already_finished' : 'not_found'
      }
      if (input.externalCalls && input.externalCalls > 0) {
        // Only what left the server is audited: provider, model, agent and the call count, never the content.
        const details = {
          actor: 'agent-runtime',
          htx_code: htxCode,
          agent: rows[0].agent,
          provider: input.provider ?? null,
          model: input.model ?? null,
          external_calls: input.externalCalls,
        }
        await tx.$executeRaw`
          SELECT audit.record_event('web', 'agent.external_call', ${id}, ${JSON.stringify(details)}::jsonb)
        `
      }
      return 'finished'
    })
  }

  async statusOf(htxCode: string, id: string): Promise<string | null> {
    const rows = await prisma.$queryRaw<{ status: string }[]>`SELECT status FROM platform.agent_runs WHERE id = ${id}::uuid AND htx_code = ${htxCode}`
    return rows[0]?.status ?? null
  }

  /**
   * A run counts once: running and fresh -> exactly its stored reservation (`reserved`; an internal-model run stores none and counts nothing);
   * finished with a cost -> that cost (`spent`); finished with an unknown cost and no stored cost -> its reservation for the rest of the month,
   * `COALESCE`d to the default because a run that started internal and ended with a paid call has none stored (`reserved`, never `spent`, so no
   * screen shows an invented figure); finished internal -> nothing. The default applies to that finished arm only, never to a running run.
   */
  async spentBetween(htxCode: string, start: Date, end: Date): Promise<PeriodSpend> {
    const rows = await prisma.$queryRaw<{ spent: number; reserved: number }[]>`
      SELECT
        COALESCE(SUM(cost_estimate) FILTER (WHERE status <> 'running'), 0)::float8 AS spent,
        COALESCE(SUM(CASE WHEN status = 'running' THEN reserved_usd ELSE COALESCE(reserved_usd, ${RUN_RESERVE_USD}::numeric) END) FILTER (
          WHERE (status = 'running' AND started_at > now() - make_interval(mins => ${RESERVATION_TTL_MINUTES}::int))
             OR (status <> 'running' AND cost_status = 'unknown' AND cost_estimate IS NULL)
        ), 0)::float8 AS reserved
      FROM platform.agent_runs
      WHERE htx_code = ${htxCode}
        AND started_at >= ${start}
        AND started_at < ${end}
    `
    return { spent: rows[0]?.spent ?? 0, reserved: rows[0]?.reserved ?? 0 }
  }

  async recentSpend(htxCode: string, now: Date): Promise<RecentSpend> {
    const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000)
    const weekBefore = new Date(now.getTime() - (1 + SPIKE_BASELINE_DAYS) * 24 * 60 * 60 * 1000)
    // The sums are the stored costs, like `spent`. A run of unknown cost has no stored cost: it adds nothing to a sum (no invented figure)
    // and is counted apart, so the alert can say its figure is a minimum.
    const rows = await prisma.$queryRaw<{ last24h: number; baseline: number; baseline_days: number; unknown_last24h: number; unknown_baseline: number }[]>`
      SELECT
        COALESCE(SUM(cost_estimate) FILTER (WHERE finished_at > ${dayAgo}), 0)::float8 AS last24h,
        COALESCE(SUM(cost_estimate) FILTER (WHERE finished_at <= ${dayAgo}), 0)::float8 AS baseline,
        COUNT(DISTINCT (finished_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date) FILTER (WHERE finished_at <= ${dayAgo} AND cost_estimate > 0)::int AS baseline_days,
        COUNT(*) FILTER (WHERE finished_at > ${dayAgo} AND cost_status = 'unknown' AND cost_estimate IS NULL)::int AS unknown_last24h,
        COUNT(*) FILTER (WHERE finished_at <= ${dayAgo} AND cost_status = 'unknown' AND cost_estimate IS NULL)::int AS unknown_baseline
      FROM platform.agent_runs
      WHERE htx_code = ${htxCode}
        AND status <> 'running'
        AND finished_at > ${weekBefore}
        AND finished_at <= ${now}
    `
    const row = rows[0]
    return {
      last24h: row?.last24h ?? 0,
      baseline: row?.baseline ?? 0,
      baselineDays: row?.baseline_days ?? 0,
      unknownLast24h: row?.unknown_last24h ?? 0,
      unknownBaseline: row?.unknown_baseline ?? 0,
    }
  }

  async existsForHtx(htxCode: string, id: string, agent?: string): Promise<boolean> {
    const rows = await prisma.$queryRaw<{ id: string }[]>`
      SELECT id::text AS id
      FROM platform.agent_runs
      WHERE id = ${id}::uuid
        AND htx_code = ${htxCode}
        AND (${agent ?? null}::text IS NULL OR agent = ${agent ?? null})
      LIMIT 1
    `
    return rows.length > 0
  }
}
