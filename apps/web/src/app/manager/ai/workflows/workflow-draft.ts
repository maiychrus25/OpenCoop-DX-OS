// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { z } from 'zod'
import { EVENT_OPS, SCHEDULED_OPS, WORKFLOW_CORE_OPS } from '@/domain/workflow-core/ops'

export const MAX_NODES = 24

export const WAIT_UNITS = {
  seconds: { label: 'Giây', factor: 1 },
  minutes: { label: 'Phút', factor: 60 },
  hours: { label: 'Giờ', factor: 3600 },
  days: { label: 'Ngày', factor: 86400 },
} as const

export const CORE_LABELS = {
  'care.nudge_staff': 'Nhắc cán bộ',
  'care.feedback_request': 'Mời gửi phản hồi',
  'care.handoff_notify': 'Báo chuyển hội thoại',
  'care.daily_digest': 'Tổng hợp chăm sóc',
  'care.demand_signals': 'Phân tích nhu cầu',
} as const

const EVENT_TOPICS = ['chat.session.idle', 'chat.session.handed_off', 'app.tea-shop.order.delivered'] as const
export const WEBHOOK_TOPICS = ['', ...EVENT_TOPICS] as const

const eventOpTopic = {
  'care.nudge_staff': EVENT_TOPICS[0],
  'care.handoff_notify': EVENT_TOPICS[1],
  'care.feedback_request': EVENT_TOPICS[2],
} as const

const id = z.string().uuid()
const base = z.object({ id, label: z.string().max(48) }).strict()
const amount = z.string().max(6)
const nodeSchema = z.discriminatedUnion('kind', [
  base.extend({ kind: z.literal('schedule'), hour: amount, minute: amount }),
  base.extend({ kind: z.literal('webhook'), topic: z.enum(WEBHOOK_TOPICS).optional() }),
  base.extend({
    kind: z.literal('wait'),
    amount,
    unit: z.enum(['seconds', 'minutes', 'hours', 'days']),
  }),
  base.extend({ kind: z.literal('core'), operation: z.enum(WORKFLOW_CORE_OPS) }),
  base.extend({ kind: z.literal('noop') }),
])
const draftSchema = z.object({
  appId: z.string().max(31),
  name: z.string().max(31),
  nodes: z.array(nodeSchema).max(MAX_NODES),
  edges: z.array(z.object({ from: id, to: id }).strict()).max(MAX_NODES * (MAX_NODES - 1) / 2),
}).strict()

export type WorkflowDraft = z.infer<typeof draftSchema>
export type WorkflowNode = z.infer<typeof nodeSchema>
export type WorkflowEdge = WorkflowDraft['edges'][number]
export type WorkflowNodeKind = WorkflowNode['kind']

export const EMPTY_DRAFT: WorkflowDraft = { appId: '', name: '', nodes: [], edges: [] }

export const NODE_LABELS = {
  schedule: 'Lịch hằng ngày',
  webhook: 'Webhook',
  wait: 'Chờ',
  core: 'Gọi thao tác lõi',
  noop: 'Bước trống',
} satisfies Record<WorkflowNodeKind, string>

export function createWorkflowNode(kind: WorkflowNodeKind): WorkflowNode {
  const node = { id: crypto.randomUUID(), label: NODE_LABELS[kind] }
  switch (kind) {
    case 'schedule': return { ...node, kind, hour: '18', minute: '0' }
    case 'wait': return { ...node, kind, amount: '5', unit: 'minutes' }
    case 'core': return { ...node, kind, operation: 'care.nudge_staff' }
    default: return { ...node, kind }
  }
}

export function isTrigger(node: WorkflowNode) {
  return node.kind === 'schedule' || node.kind === 'webhook'
}

export function nodeTitle(draft: WorkflowDraft, node: WorkflowNode) {
  return `${draft.nodes.indexOf(node) + 1}. ${node.label.trim() || NODE_LABELS[node.kind]}`
}

interface Placement {
  column: number
  row: number
}

export function layoutWorkflow(draft: WorkflowDraft) {
  const nodes = new Map(draft.nodes.map((node) => [node.id, node]))
  if (nodes.size !== draft.nodes.length) throw new Error('Các bước phải có ID riêng.')

  const incoming = new Map(draft.nodes.map((node) => [node.id, 0]))
  const outgoing = new Map(draft.nodes.map((node) => [node.id, new Set<string>()]))
  for (const { from, to } of draft.edges) {
    const source = nodes.get(from)
    const target = nodes.get(to)
    if (!source || !target) throw new Error('Đường nối phải đi qua các bước trong sơ đồ.')
    if (isTrigger(target)) throw new Error('Bước bắt đầu không nhận đường nối.')
    if (source.kind === 'core') throw new Error('Gọi thao tác lõi là bước kết thúc.')
    const next = outgoing.get(from)!
    if (next.has(to)) throw new Error('Đường nối đã tồn tại.')
    next.add(to)
    incoming.set(to, incoming.get(to)! + 1)
  }

  const roots = draft.nodes.filter((node) => incoming.get(node.id) === 0)
  const queue = roots.map((node) => node.id)
  const columns = new Map(queue.map((key) => [key, 0]))
  const rows = new Map<number, number>()
  const placements = new Map<string, Placement>()
  for (const key of queue) {
    const column = columns.get(key)!
    const row = rows.get(column) ?? 0
    placements.set(key, { column, row })
    rows.set(column, row + 1)
    for (const next of Array.from(outgoing.get(key)!)) {
      columns.set(next, Math.max(columns.get(next) ?? 0, column + 1))
      const left = incoming.get(next)! - 1
      incoming.set(next, left)
      if (left === 0) queue.push(next)
    }
  }
  if (placements.size !== nodes.size) throw new Error('Đường nối này tạo vòng lặp.')
  return { placements, roots, outgoing }
}

export function parseWorkflowDraft(text: string): WorkflowDraft | null {
  try {
    const draft = draftSchema.parse(JSON.parse(text))
    if (draft.nodes.filter(isTrigger).length > 1) return null
    layoutWorkflow(draft)
    return draft
  } catch {
    return null
  }
}

export function addWorkflowEdge(draft: WorkflowDraft, from: string, to: string): WorkflowDraft {
  const next = { ...draft, edges: [...draft.edges, { from, to }] }
  layoutWorkflow(next)
  return next
}

export function removeWorkflowNode(draft: WorkflowDraft, id: string): WorkflowDraft {
  return {
    ...draft,
    nodes: draft.nodes.filter((node) => node.id !== id),
    edges: draft.edges.filter(({ from, to }) => from !== id && to !== id),
  }
}

function fixedInteger(value: string, min: number, max: number) {
  const number = Number(value)
  return /^\d+$/.test(value) && number >= min && number <= max ? number : null
}

const slug = /^[a-z][a-z0-9-]{1,30}$/
const weekSeconds = 7 * WAIT_UNITS.days.factor

export function buildWorkflowExport(value: WorkflowDraft) {
  const parsed = draftSchema.safeParse(value)
  if (!parsed.success) throw new Error('Bản nháp chứa bước hoặc thông số chưa được hỗ trợ.')
  const draft = parsed.data
  const appId = draft.appId.trim()
  const name = draft.name.trim()
  if (!slug.test(appId)) throw new Error('ID mini-app cần 2–31 ký tự, bắt đầu bằng chữ thường và chỉ dùng a–z, 0–9, dấu gạch ngang.')
  if (!slug.test(name)) throw new Error('Tên workflow cần 2–31 ký tự, bắt đầu bằng chữ thường và chỉ dùng a–z, 0–9, dấu gạch ngang.')
  if (`app-${appId}-${name}`.length > 36) throw new Error('ID mini-app và tên workflow cộng lại tối đa 31 ký tự.')
  const { placements, roots, outgoing } = layoutWorkflow(draft)
  const triggers = draft.nodes.filter(isTrigger)
  if (triggers.length !== 1) throw new Error('Thêm đúng một bước bắt đầu: lịch hằng ngày hoặc webhook.')
  if (roots.length !== 1) throw new Error('Có bước chưa nối vào đường đi từ bước bắt đầu.')
  if (draft.nodes.length < 2) throw new Error('Nối bước bắt đầu với ít nhất một bước tiếp theo.')

  const trigger = triggers[0]
  const elapsed = new Map<string, number>()
  const names = new Map(draft.nodes.map((node) => [node.id, nodeTitle(draft, node)]))
  const waitTimes = new Map<string, number>()
  const ops = new Set<(typeof WORKFLOW_CORE_OPS)[number]>()
  const nodes = draft.nodes.map((node) => {
    const { column, row } = placements.get(node.id)!
    if (!node.label.trim()) throw new Error('Nhập tên cho từng bước.')
    const common = { id: node.id, name: names.get(node.id)!, position: [column * 240, row * 128] }
    switch (node.kind) {
      case 'schedule': {
        const hour = fixedInteger(node.hour, 0, 23)
        const minute = fixedInteger(node.minute, 0, 59)
        if (hour === null || minute === null) throw new Error('Nhập giờ từ 0–23 và phút từ 0–59.')
        return {
          ...common,
          type: 'n8n-nodes-base.scheduleTrigger',
          typeVersion: 1.2,
          parameters: { rule: { interval: [{ field: 'cronExpression', expression: `${minute} ${hour} * * *` }] } },
        }
      }
      case 'webhook':
        return {
          ...common,
          type: 'n8n-nodes-base.webhook',
          typeVersion: 2,
          webhookId: node.id,
          parameters: { httpMethod: 'POST', path: `app-${appId}/${name}`, responseMode: 'onReceived' },
        }
      case 'wait': {
        const factor = WAIT_UNITS[node.unit].factor
        const amount = fixedInteger(node.amount, 1, weekSeconds / factor)
        if (amount === null) throw new Error('Thời gian chờ phải là số nguyên dương, tối đa 7 ngày mỗi bước.')
        waitTimes.set(node.id, amount * factor)
        return {
          ...common, type: 'n8n-nodes-base.wait', typeVersion: 1.1,
          parameters: { resume: 'timeInterval', unit: node.unit, amount },
        }
      }
      case 'core': {
        const fromWebhook = trigger.kind === 'webhook'
        const supported = fromWebhook ? EVENT_OPS : SCHEDULED_OPS
        if (!supported.includes(node.operation)) throw new Error('Chọn thao tác lõi tương thích với bước bắt đầu Lịch hoặc Webhook.')
        if (trigger.kind === 'webhook') {
          if (!trigger.topic) throw new Error('Chọn chủ đề outbox cho webhook gọi thao tác lõi.')
          const topic = eventOpTopic[node.operation as keyof typeof eventOpTopic]
          if (trigger.topic !== topic) throw new Error('Chủ đề outbox đã chọn không khớp với thao tác lõi.')
        }
        ops.add(node.operation)
        return {
          ...common,
          type: 'n8n-nodes-base.httpRequest',
          typeVersion: 4.2,
          parameters: {
            method: 'POST',
            url: `http://apisix:9081/workflow-core/${appId}/${node.operation}`,
            authentication: 'none',
            sendBody: true,
            contentType: 'json',
            specifyBody: 'json',
            jsonBody: fromWebhook ? '={{ $json.body }}' : '{}',
            options: { timeout: 30000, redirect: { redirect: { followRedirects: false } } },
          },
        }
      }
      case 'noop':
        return { ...common, type: 'n8n-nodes-base.noOp', typeVersion: 1, parameters: {} }
    }
  })

  for (const key of Array.from(placements.keys())) {
    const current = (elapsed.get(key) ?? 0) + (waitTimes.get(key) ?? 0)
    if (current > weekSeconds) throw new Error('Tổng thời gian chờ trên một đường đi vượt quá 7 ngày.')
    for (const next of Array.from(outgoing.get(key)!)) elapsed.set(next, Math.max(elapsed.get(next) ?? 0, current))
  }

  const connections = Object.fromEntries(
    Array.from(outgoing).filter(([, targets]) => targets.size).map(([source, targets]) => [
      names.get(source)!,
      { main: [Array.from(targets).map((target) => ({ node: names.get(target)!, type: 'main', index: 0 }))] },
    ]),
  )
  const document = { name, active: false, nodes, connections, settings: { executionOrder: 'v1' } }
  const manifest = {
    name,
    file: `workflows/${name}.json`,
    ...(trigger.kind === 'webhook' && trigger.topic ? { on: trigger.topic } : {}),
    ...(ops.size ? { ops: Array.from(ops) } : {}),
  }
  return { document, manifest }
}
