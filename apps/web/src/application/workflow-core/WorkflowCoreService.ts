// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { AppNotification, AppNotifier, AppNotifyBudget, AppNotifyContext } from '@/domain/apps/ports/AppNotifier'
import type { TelegramRepository } from '@/domain/telegram/ports/TelegramRepository'
import { ForbiddenError } from '@/domain/errors'
import { logger } from '@/lib/logger'
import { EVENT_OPS, FEEDBACK_ASKED_OP, type RunMeta, type RunOutcome, type WorkflowCoreOp, type WorkflowCoreStore, type WorkflowRunKey } from '@/domain/workflow-core/ops'
import { isPlainText } from '@/application/care/guard'
import { conversationPath } from '@/application/care/conversation-link'
import type { ChatSessionService } from '@/application/agent/session/ChatSessionService'

export type WorkflowCoreResult = { htxCode: string; status: 'done' | 'duplicate' | 'skipped' | 'failed' | 'limited'; reason?: string }
/** `eventId` is the `id` of the outbox envelope; event ops (nudge, handoff, feedback) refuse to run without a real one. */
export type WorkflowCoreInput = {
  eventId?: number | null
  subject?: string | null
  /** The key day of a scheduled run being replayed (YYYY-MM-DD). Set by the retry sweeper only: the route's schema does not accept it. Event ops ignore it. */
  replayDay?: string
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** The key day of an event op: the key is (op, event id), whatever day it arrives. */
const EVENT_DAY = '2000-01-01'
const DAY_MS = 24 * 60 * 60 * 1000
const FEEDBACK_WINDOW_MS = 30 * DAY_MS
const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000
const CHANNELS: AppNotification['channels'] = ['in_app', 'telegram']
const BODY_MAX = 500
/** What a manager reads for each intent A13 records. */
const INTENT_LABELS: Record<string, string> = {
  product: 'hỏi sản phẩm', price: 'hỏi giá', stock: 'hỏi còn hàng', order: 'muốn đặt', trace: 'hỏi nguồn gốc', certificate: 'hỏi chứng nhận', complaint: 'khiếu nại', other: 'khác',
}
/** The core's care ops have a budget of their own, so a burst of handoffs cannot be starved by (or starve) a plugin's 30 an hour. */
export const CARE_NOTIFY_BUDGET: AppNotifyBudget = { scope: 'workflow-core', perHour: 120 }
/** Fixed and polite: the AI does not write this one, so it can never promise, price or advise. */
export const FEEDBACK_TEXT =
  'Cảm ơn bạn đã mua hàng. Đơn của bạn đã được giao, bạn thấy sản phẩm thế nào? Bạn cứ trả lời ngay tại đây, chúng tôi rất muốn nghe ý kiến của bạn.'

type Deps = {
  store: WorkflowCoreStore
  notifier: AppNotifier
  sessions: Pick<ChatSessionService, 'recordAssistantTurn' | 'markEntered'>
  telegram: Pick<TelegramRepository, 'enqueue'>
  now?: () => Date
}
type Ctx = AppNotifyContext & { appId: string }
type Outcome = { skip: string } | { notify: AppNotification[] } | { done: true }

/** The five fixed operations n8n workflows call. Each is idempotent by (op, cooperative, subject, Vietnam day). */
export class WorkflowCoreService {
  constructor(private readonly deps: Deps) {}

  async run(op: WorkflowCoreOp, ctx: Ctx, input: WorkflowCoreInput): Promise<WorkflowCoreResult> {
    const now = (this.deps.now ?? (() => new Date()))()
    const day = input.replayDay ?? vietnamDay(now)
    // A replay of an earlier Vietnam day: the key AND the data window follow that day, so figures of today are never sent under yesterday's key.
    const replayedDay = input.replayDay !== undefined && input.replayDay !== vietnamDay(now) ? input.replayDay : null
    // An event op acts on what the outbox says happened, never on the body: the n8n webhook has no secret, so the body may be forged.
    const event = EVENT_OPS.includes(op) ? await this.verifiedEvent(op, ctx, input) : null
    const sessionId = event === null ? null : sessionOf(event)
    // Event ops run once per event (the key's day is a constant, so a retry after midnight is still the same run); the week's
    // Monday stands for the day of a weekly run.
    const key: WorkflowRunKey =
      event !== null
        ? { op, htxCode: ctx.htxCode, subject: `event:${input.eventId}`, day: EVENT_DAY }
        : { op, htxCode: ctx.htxCode, subject: op === 'care.daily_digest' ? 'digest' : 'demand', day: op === 'care.demand_signals' ? mondayOf(day) : day }
    const meta = { eventId: event === null ? null : (input.eventId ?? null), appId: ctx.appId }
    if (event !== null && sessionId === null) return this.skipBeforeClaim(input, key, meta, ctx, 'no_session')
    // The sessions stay open after the switch is turned off, but the cooperative asked for no care: nothing is sent for them.
    if (event !== null && !(await this.deps.store.careHtxCodes()).includes(ctx.htxCode)) return this.skipBeforeClaim(input, key, meta, ctx, 'care_off')
    // A fresh schedule fans out only over cooperatives with care on; a replay of a scheduled run (the sweeper) must make the same check, because care may have been turned off since.
    if (event === null && input.replayDay !== undefined && !(await this.deps.store.careHtxCodes()).includes(ctx.htxCode)) return this.skipBeforeClaim(input, key, meta, ctx, 'care_off')
    const claim = await this.deps.store.claim(key, meta)
    if (claim === null) return { htxCode: ctx.htxCode, status: 'duplicate' }
    const { attempt } = claim
    try {
      const outcome = await this.perform(op, ctx, sessionId, now, key, event, replayedDay)
      if ('skip' in outcome) {
        // A skip is not "done": the row stays free to take, so a redelivery may run again, as it could when the row was deleted.
        await this.end(key, attempt, { status: 'skipped', reason: outcome.skip })
        return skipped(ctx, outcome.skip)
      }
      if ('notify' in outcome) {
        // Resumes after the steps an earlier attempt sent: a retry after notification 2 of 2 failed sends only the second.
        // Resuming at effectsDone relies on every attempt building the same notification list in the same order (true today: nudge_staff has two fixed steps, handoff_notify one).
        for (let i = claim.effectsDone; i < outcome.notify.length; i++) {
          const sent = await this.deps.notifier.send(ctx, outcome.notify[i], CARE_NOTIFY_BUDGET)
          if (sent.limited) {
            // Reported as limited (the route answers 429): the run is not "done", a retry may send it, from this step on.
            await this.end(key, attempt, { status: 'limited', reason: 'rate_limited' })
            return { htxCode: ctx.htxCode, status: 'limited', reason: 'rate_limited' }
          }
          if (!(await this.deps.store.markEffect(key, attempt, i + 1))) {
            logger.warn('workflow-core: the run was taken over by another attempt; this one stops sending', { op, htxCode: ctx.htxCode, attempt })
            return { htxCode: ctx.htxCode, status: 'duplicate' }
          }
        }
      }
      await this.end(key, attempt, { status: 'done' })
      return { htxCode: ctx.htxCode, status: 'done' }
    } catch (error) {
      try {
        const state = await this.deps.store.fail(key, attempt, errorCodeOf(error))
        if (state === 'dead_letter') logger.error('workflow-core: the run is a dead letter', { op, htxCode: ctx.htxCode, attempt })
        if (state === 'fenced') logger.warn('workflow-core: a fenced attempt failed; the run belongs to another attempt', { op, htxCode: ctx.htxCode, attempt })
      } catch (recordError) {
        // The lease expires and the next delivery takes the run over: the original error is the one to report.
        logger.error('workflow-core: the failure could not be recorded', { op, htxCode: ctx.htxCode, error: recordError })
      }
      throw error
    }
  }

  /** A fresh delivery that skips leaves no row. A replay of a row that exists (the sweeper) must end it, or the sweeper would pick it again forever. */
  private async skipBeforeClaim(input: WorkflowCoreInput, key: WorkflowRunKey, meta: RunMeta, ctx: Ctx, reason: string): Promise<WorkflowCoreResult> {
    if (input.replayDay !== undefined) {
      const claim = await this.deps.store.claim(key, meta)
      if (claim !== null) await this.end(key, claim.attempt, { status: 'skipped', reason })
    }
    return skipped(ctx, reason)
  }

  private async end(key: WorkflowRunKey, attempt: number, outcome: RunOutcome): Promise<void> {
    if (!(await this.deps.store.finish(key, attempt, outcome))) {
      logger.warn('workflow-core: a fenced finish, the run belongs to another attempt now', { op: key.op, htxCode: key.htxCode, attempt, status: outcome.status })
    }
  }

  /** The outbox row must exist with this id, for this cooperative, with a topic that one of this app's workflows declared for this op. */
  private async verifiedEvent(op: WorkflowCoreOp, ctx: Ctx, input: WorkflowCoreInput) {
    const event = input.eventId ? await this.deps.store.findEvent(input.eventId) : null
    if (event === null || event.htxCode !== ctx.htxCode || (input.subject != null && input.subject !== event.subject) || !declaredTopics(ctx.manifest, op).some((on) => topicMatches(on, event.topic))) {
      throw new ForbiddenError('EVENT_NOT_FOUND', 'EVENT_NOT_FOUND')
    }
    return event
  }

  private async perform(op: WorkflowCoreOp, ctx: Ctx, sessionId: string | null, now: Date, key: WorkflowRunKey, event: { payload: Record<string, unknown> } | null, replayedDay: string | null): Promise<Outcome> {
    const { store } = this.deps
    if (op === 'care.daily_digest') {
      // `waiting` is the live count of sessions that wait now: it cannot be read for a past day, so a replayed digest ends instead of sending today's number.
      if (replayedDay !== null) return { skip: 'replay_window_unavailable' }
      const digest = await store.dayDigest(ctx.htxCode, new Date(now.getTime() - DAY_MS))
      if (digest.sessions === 0 && digest.waiting === 0) return { skip: 'nothing_to_report' }
      // The lines are the model's summaries of customer text: they pass the allowlist of a reply, and one that fails is dropped.
      const lines = digest.lines.filter(isPlainText).slice(0, 5).map((l) => `- ${l}`)
      const head = `Trong ngày có ${digest.sessions} phiên tư vấn, ${digest.waiting} phiên đang chờ trả lời.`
      return notify(['manager'], 'Tóm tắt chăm sóc khách hôm nay', [head, ...lines].join('\n'))
    }
    if (op === 'care.demand_signals') {
      // The 7 days that end with the replayed Vietnam day (and never after now); an unreplayed run keeps "the 7 days up to now".
      const until = replayedDay === null ? now : new Date(Math.min(now.getTime(), endOfVietnamDay(replayedDay).getTime()))
      const demand = await store.demandSignals(ctx.htxCode, new Date(until.getTime() - 7 * DAY_MS), until)
      if (demand.products.length === 0 && demand.intents.length === 0) return { skip: 'nothing_to_report' }
      const list = (items: { name: string; count: number }[]) => items.map((i) => `${i.name} (${i.count})`).join(', ')
      const parts = [demand.products.length ? `Sản phẩm được hỏi nhiều: ${list(demand.products)}.` : '', demand.intents.length ? `Nhu cầu hay gặp: ${list(demand.intents.map((i) => ({ ...i, name: INTENT_LABELS[i.name] ?? 'khác' })))}.` : '']
      return notify(['manager'], 'Nhu cầu của khách trong tuần', parts.filter(Boolean).join('\n'))
    }
    const session = sessionId === null ? null : await store.careSession(ctx.htxCode, sessionId)
    if (session === null) return { skip: 'no_session' }
    if (op === 'care.nudge_staff') {
      if (session.status === 'closed') return { skip: 'session_closed' }
      if (session.lastRole !== 'user') return { skip: 'already_answered' }
      // One notification per role, because each role has its own conversations screen.
      return notifyRoles(['officer', 'manager'], session.id, 'Khách đang chờ trả lời', 'Một phiên tư vấn khách đã chờ từ 4 giờ trở lên mà chưa có ai trả lời. Hãy mở trang Hội thoại để tiếp nhận.')
    }
    if (op === 'care.handoff_notify') {
      if (session.assignedTo) {
        // The person who clicked the takeover knows; a manager's reassignment names another actor.
        if (event?.payload.actor === session.assignedTo) return { skip: 'self_takeover' }
        const role = (await store.memberRoles(ctx.htxCode, session.assignedTo)).includes('manager') ? 'manager' : 'officer'
        return { notify: [{ ...notification({ users: [session.assignedTo] }, 'Bạn có một phiên tư vấn cần trả lời', 'Một phiên tư vấn khách vừa được giao cho bạn. Hãy mở trang Hội thoại để trả lời.'), link: conversationPath(role, session.id) }] }
      }
      return notifyRoles(['officer'], session.id, 'Có phiên tư vấn cần người thật', 'Một phiên tư vấn khách cần người thật trả lời và chưa có ai nhận. Hãy mở trang Hội thoại để tiếp nhận.')
    }
    return this.askFeedback(ctx, session, now, key)
  }

  private async askFeedback(ctx: Ctx, session: NonNullable<Awaited<ReturnType<WorkflowCoreStore['careSession']>>>, now: Date, key: WorkflowRunKey): Promise<Outcome> {
    const { store } = this.deps
    if (now.getTime() - session.lastMessageAt.getTime() > FEEDBACK_WINDOW_MS) return { skip: 'session_too_old' }
    // Only Telegram can be answered today; Zalo stays behind its verification gates and the web has no chat to push into.
    if (session.channel !== 'telegram') return { skip: 'channel_unsupported' }
    // The AI stays silent while staff hold the session, and a closed one has no conversation to write into.
    if (session.status !== 'open') return { skip: 'session_not_open' }
    if (await store.customerOptedOut(ctx.htxCode, session.channel, session.externalUserId)) return { skip: 'opted_out' }
    if (await store.wasAsked(ctx.htxCode, session.id)) return { skip: 'already_asked' }
    const name = await store.htxName(ctx.htxCode)
    // The customer may be in two cooperatives: the text names this one, and their next message goes to it.
    const text = name ? `[${name}] ${FEEDBACK_TEXT}` : FEEDBACK_TEXT
    const asked: WorkflowRunKey = { op: FEEDBACK_ASKED_OP, htxCode: ctx.htxCode, subject: session.id, day: key.day }
    if (!(await store.claimMarker(asked))) return { skip: 'already_asked' }
    try {
      await this.deps.sessions.markEntered(ctx.htxCode, session.id)
      await this.deps.telegram.enqueue([{ htxCode: ctx.htxCode, chatId: session.externalUserId, op: 'send', text, purpose: 'reply' }])
    } catch (error) {
      await store.release(asked)
      throw error
    }
    // The message is queued, so the session stays "asked" whatever happens next: a failure here must never lead to a second send.
    try {
      await this.deps.sessions.recordAssistantTurn(ctx.htxCode, session.id, text, null, 'open')
    } catch (error) {
      logger.error('care.feedback_request: queued, but the assistant turn was not recorded', { sessionId: session.id, error })
    }
    return { done: true }
  }
}

/** `error.code ?? error.name`, never the message: a message can carry a customer's text or SQL parameters. */
function errorCodeOf(error: unknown): string {
  const e = error as { code?: unknown; name?: unknown } | null
  const pick = (v: unknown) => (typeof v === 'string' || typeof v === 'number') && String(v) !== '' ? String(v) : null
  return (pick(e?.code) ?? pick(e?.name) ?? 'Error').slice(0, 120)
}

function skipped(ctx: Ctx, reason: string): WorkflowCoreResult {
  return { htxCode: ctx.htxCode, status: 'skipped', reason }
}

function notification(audience: AppNotification['audience'], title: string, body: string): AppNotification {
  return { audience, title, body: body.slice(0, BODY_MAX), channels: CHANNELS }
}

function notify(roles: ('officer' | 'manager')[], title: string, body: string): Outcome {
  return { notify: [notification({ roles }, title, body)] }
}

function notifyRoles(roles: ('officer' | 'manager')[], sessionId: string, title: string, body: string): Outcome {
  return { notify: roles.map((role) => ({ ...notification({ roles: [role] }, title, body), link: conversationPath(role, sessionId) })) }
}

/** The session an event is about: its payload says so; the subject of a `chat.session.*` event is the session id too. */
function sessionOf(event: { payload: Record<string, unknown>; subject: string | null }): string | null {
  const fromPayload = event.payload.session_id
  const candidate = typeof fromPayload === 'string' ? fromPayload : (event.subject ?? '')
  return UUID_RE.test(candidate) ? candidate.toLowerCase() : null
}

/** The calendar day in Vietnam (UTC+7) as YYYY-MM-DD. */
export function vietnamDay(now: Date): string {
  return new Date(now.getTime() + VIETNAM_OFFSET_MS).toISOString().slice(0, 10)
}

/** The instant a Vietnam calendar day ends (the next 00:00 in UTC+7). */
function endOfVietnamDay(day: string): Date {
  return new Date(new Date(`${day}T00:00:00Z`).getTime() + DAY_MS - VIETNAM_OFFSET_MS)
}

function mondayOf(day: string): string {
  const date = new Date(`${day}T00:00:00Z`)
  return new Date(date.getTime() - ((date.getUTCDay() + 6) % 7) * DAY_MS).toISOString().slice(0, 10)
}

/** The `on` topics of this app's workflows that declare `op`. */
function declaredTopics(manifest: Record<string, unknown>, op: string): string[] {
  const items = Array.isArray(manifest.workflows) ? (manifest.workflows as { on?: unknown; ops?: unknown }[]) : []
  return items.flatMap((w) => (typeof w.on === 'string' && Array.isArray(w.ops) && w.ops.includes(op) ? [w.on] : []))
}

function topicMatches(pattern: string, topic: string): boolean {
  return pattern.endsWith('.*') ? topic.startsWith(pattern.slice(0, -1)) : pattern === topic
}
