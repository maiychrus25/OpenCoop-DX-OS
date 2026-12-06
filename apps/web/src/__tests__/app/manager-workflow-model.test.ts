// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import {
  addWorkflowEdge, buildWorkflowExport, parseWorkflowDraft, removeWorkflowNode,
  type WorkflowDraft,
} from '@/app/manager/ai/workflows/workflow-draft'

const trigger = '11111111-1111-4111-8111-111111111111'
const wait = '22222222-2222-4222-8222-222222222222'
const action = '33333333-3333-4333-8333-333333333333'

const draft: WorkflowDraft = {
  appId: 'tea-shop',
  name: 'draft-care',
  nodes: [
    { id: trigger, kind: 'webhook', label: 'Nhận sự kiện', topic: 'app.tea-shop.order.delivered' },
    { id: wait, kind: 'wait', label: 'Chờ', amount: '2', unit: 'days' },
    { id: action, kind: 'core', label: 'Phản hồi', operation: 'care.feedback_request' },
  ],
  edges: [{ from: trigger, to: wait }, { from: wait, to: action }],
}

it('emits a scoped webhook and fixed allowlisted URL, pass-through expression and redirect guard', () => {
  const { document, manifest } = buildWorkflowExport(draft)
  expect(manifest).toEqual({
    name: 'draft-care',
    file: 'workflows/draft-care.json',
    on: 'app.tea-shop.order.delivered',
    ops: ['care.feedback_request'],
  })
  expect(document).toMatchObject({
    active: false,
    nodes: [
      { type: 'n8n-nodes-base.webhook', typeVersion: 2, parameters: { path: 'app-tea-shop/draft-care' } },
      { type: 'n8n-nodes-base.wait', typeVersion: 1.1, parameters: { amount: 2, unit: 'days' } },
      {
        type: 'n8n-nodes-base.httpRequest',
        typeVersion: 4.2,
        parameters: {
          url: 'http://apisix:9081/workflow-core/tea-shop/care.feedback_request',
          jsonBody: '={{ $json.body }}',
          options: { redirect: { redirect: { followRedirects: false } } },
        },
      },
    ],
    connections: {
      '1. Nhận sự kiện': { main: [[{ node: '2. Chờ', type: 'main', index: 0 }]] },
      '2. Chờ': { main: [[{ node: '3. Phản hồi', type: 'main', index: 0 }]] },
    },
  })
})

it('rejects cycles, unknown endpoints and unsupported stored nodes before export', () => {
  const extraWait = '44444444-4444-4444-8444-444444444444'
  const chain: WorkflowDraft = {
    ...draft,
    nodes: [...draft.nodes, { id: extraWait, kind: 'wait', label: 'Chờ thêm', amount: '1', unit: 'days' }],
    edges: [...draft.edges, { from: wait, to: extraWait }],
  }
  expect(() => addWorkflowEdge(chain, extraWait, wait)).toThrow(/vòng lặp/)
  expect(() => addWorkflowEdge(chain, trigger, 'missing')).toThrow()
  expect(parseWorkflowDraft(JSON.stringify({
    ...draft, nodes: [{ id: trigger, kind: 'code', label: 'Unsupported' }],
  }))).toBeNull()
  expect(parseWorkflowDraft(JSON.stringify({
    ...draft, nodes: [draft.nodes[0], { ...draft.nodes[2], operation: 'evil.code' }], edges: [],
  }))).toBeNull()
  const unexpected = {
    ...draft, nodes: [draft.nodes[0], ...draft.nodes.slice(1, 2), {
      ...draft.nodes[2],
      url: 'https://outside.example/',
      parameters: { jsonBody: '={{ $env.PASSWORD }}' },
    }],
  }
  expect(parseWorkflowDraft(JSON.stringify(unexpected))).toBeNull()
  expect(() => buildWorkflowExport(unexpected)).toThrow(/chưa được hỗ trợ/)
  expect(removeWorkflowNode(draft, wait)).toMatchObject({ edges: [], nodes: [draft.nodes[0], draft.nodes[2]] })
})

it('limits total wait time per path while accepting independent branches of seven days each', () => {
  const extraWait = '44444444-4444-4444-8444-444444444444'
  const branches: WorkflowDraft = {
    ...draft,
    nodes: [
      draft.nodes[0],
      { id: wait, kind: 'wait', label: 'Nhánh một', amount: '7', unit: 'days' },
      { id: extraWait, kind: 'wait', label: 'Nhánh hai', amount: '7', unit: 'days' },
    ],
    edges: [{ from: trigger, to: wait }, { from: trigger, to: extraWait }],
  }
  expect(buildWorkflowExport(branches).document.nodes).toHaveLength(3)
  expect(() => buildWorkflowExport({ ...branches, edges: [{ from: trigger, to: wait }, { from: wait, to: extraWait }] }))
    .toThrow(/7 ngày/)
})

it('requires one connected trigger and matches the core operation to the trigger', () => {
  expect(() => buildWorkflowExport({ ...draft, edges: [draft.edges[0]] })).toThrow(/chưa nối/)
  expect(() => buildWorkflowExport({ ...draft, appId: '../outside' })).toThrow(/ID mini-app/)
  expect(() => buildWorkflowExport({
    ...draft,
    nodes: [{ id: trigger, kind: 'webhook', label: 'Webhook' }, ...draft.nodes.slice(1)],
  })).toThrow(/Chọn chủ đề outbox/)
  expect(() => buildWorkflowExport({
    ...draft,
    nodes: [{ id: trigger, kind: 'webhook', label: 'Webhook', topic: 'chat.session.idle' }, ...draft.nodes.slice(1)],
  })).toThrow(/không khớp/)
  expect(() => buildWorkflowExport({
    ...draft,
    nodes: [{ id: trigger, kind: 'schedule', label: 'Lịch', hour: '18', minute: '5' }, ...draft.nodes.slice(1)],
  })).toThrow(/Webhook/)
  const scheduled: WorkflowDraft = {
    ...draft,
    nodes: [
      { id: trigger, kind: 'schedule', label: 'Lịch', hour: '18', minute: '5' },
      { id: action, kind: 'core', label: 'Tổng hợp', operation: 'care.daily_digest' },
    ],
    edges: [{ from: trigger, to: action }],
  }
  expect(buildWorkflowExport(scheduled).document.nodes).toMatchObject([
    { parameters: { rule: { interval: [{ field: 'cronExpression', expression: '5 18 * * *' }] } } },
    { parameters: { jsonBody: '{}' } },
  ])
})
