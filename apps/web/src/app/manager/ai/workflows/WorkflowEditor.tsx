// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import { useEffect, useState } from 'react'
import { ArrowDownToLine, CalendarClock, Circle, Clock, Link2, Trash2, Webhook, Workflow } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Panel } from '@/components/ui/Panel'
import {
  addWorkflowEdge, buildWorkflowExport, CORE_LABELS, createWorkflowNode, EMPTY_DRAFT, isTrigger, layoutWorkflow,
  MAX_NODES, NODE_LABELS, nodeTitle, parseWorkflowDraft, removeWorkflowNode, WAIT_UNITS, WEBHOOK_TOPICS,
  type WorkflowDraft, type WorkflowNode, type WorkflowNodeKind,
} from './workflow-draft'
import styles from './WorkflowEditor.module.css'

const NODE_ICONS = { schedule: CalendarClock, webhook: Webhook, wait: Clock, core: Workflow, noop: Circle }

const nodeWidth = 164
const nodeHeight = 76
const columnStep = 210
const rowStep = 104
const margin = 20

function WorkflowGraph({ draft, selected, onSelect }: {
  draft: WorkflowDraft
  selected?: string
  onSelect: (id: string) => void
}) {
  const { placements } = layoutWorkflow(draft)
  const positions = new Map(Array.from(placements).map(([key, { column, row }]) => [
    key, { x: margin + column * columnStep, y: margin + row * rowStep },
  ]))
  const rows = Array.from(positions.values())
  const width = Math.max(0, ...rows.map(({ x }) => x)) + nodeWidth + margin
  const height = Math.max(0, ...rows.map(({ y }) => y)) + nodeHeight + margin

  return (
    <div className={styles.viewport} role="region" aria-label="Sơ đồ các bước" tabIndex={0}>
      {!draft.nodes.length ? (
        <p className={styles.empty}>Thêm lịch hằng ngày hoặc webhook để bắt đầu.</p>
      ) : (
        <div className={styles.graph} style={{ width, height }}>
          <svg className={styles.edges} width={width} height={height} aria-hidden="true">
            {draft.edges.map(({ from, to }) => {
              const source = positions.get(from)!
              const target = positions.get(to)!
              const x1 = source.x + nodeWidth
              const y1 = source.y + nodeHeight / 2
              const x2 = target.x - 6
              const y2 = target.y + nodeHeight / 2
              const middle = (x1 + x2) / 2
              return (
                <g key={`${from}/${to}`}>
                  <path d={`M ${x1} ${y1} C ${middle} ${y1} ${middle} ${y2} ${x2} ${y2}`} />
                  <path d={`M ${x2 - 5} ${y2 - 5} L ${x2} ${y2} L ${x2 - 5} ${y2 + 5}`} />
                </g>
              )
            })}
          </svg>
          {draft.nodes.map((node) => {
            const Icon = NODE_ICONS[node.kind]
            const { x, y } = positions.get(node.id)!
            return (
              <button
                key={node.id}
                type="button"
                className={styles.node}
                style={{ left: x, top: y, width: nodeWidth, height: nodeHeight }}
                aria-pressed={selected === node.id}
                aria-controls="workflow-inspector"
                aria-label={nodeTitle(draft, node)}
                title={nodeTitle(draft, node)}
                onClick={() => onSelect(node.id)}
              >
                <span className={styles.nodeKind}><Icon size={16} aria-hidden="true" /> {NODE_LABELS[node.kind]}</span>
                <span className={styles.nodeLabel}>{nodeTitle(draft, node)}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

function NodeSettings({ node, onChange }: { node: WorkflowNode; onChange: (node: WorkflowNode) => void }) {
  return (
    <>
      <label className={styles.field}>
        Tên bước
        <input maxLength={48} value={node.label} onChange={(event) => onChange({ ...node, label: event.target.value })} />
      </label>
      {node.kind === 'schedule' && (
        <>
          <div className={styles.fields}>
            <label className={styles.field}>
              Giờ (0–23)
              <input inputMode="numeric" maxLength={2} value={node.hour} onChange={(event) => onChange({ ...node, hour: event.target.value })} />
            </label>
            <label className={styles.field}>
              Phút (0–59)
              <input inputMode="numeric" maxLength={2} value={node.minute} onChange={(event) => onChange({ ...node, minute: event.target.value })} />
            </label>
          </div>
          <p className={styles.hint}>Lịch dùng múi giờ của n8n khi triển khai.</p>
        </>
      )}
      {node.kind === 'webhook' && (
        <label className={styles.field}>
          Nguồn sự kiện
          <select value={node.topic ?? ''} onChange={(event) => onChange({ ...node, topic: event.target.value as typeof node.topic })}>
            {WEBHOOK_TOPICS.map((topic) => <option key={topic} value={topic}>{topic || 'Chỉ webhook'}</option>)}
          </select>
        </label>
      )}
      {node.kind === 'wait' && (
        <div className={styles.fields}>
          <label className={styles.field}>
            Thời lượng
            <input inputMode="numeric" maxLength={6} value={node.amount} onChange={(event) => onChange({ ...node, amount: event.target.value })} />
          </label>
          <label className={styles.field}>
            Đơn vị
            <select value={node.unit} onChange={(event) => onChange({ ...node, unit: event.target.value as typeof node.unit })}>
              {Object.entries(WAIT_UNITS).map(([value, unit]) => <option key={value} value={value}>{unit.label}</option>)}
            </select>
          </label>
        </div>
      )}
      {node.kind === 'core' && (
        <label className={styles.field}>
          Thao tác lõi
          <select value={node.operation} onChange={(event) => onChange({ ...node, operation: event.target.value as typeof node.operation })}>
            {Object.entries(CORE_LABELS).map(([operation, label]) => <option key={operation} value={operation}>{label}</option>)}
          </select>
        </label>
      )}
    </>
  )
}

const WORKFLOW_DRAFT_PREFIX = 'dxos:workflow-draft:v1:'

export function WorkflowEditor({ scope }: { scope: string }) {
  const storageKey = `${WORKFLOW_DRAFT_PREFIX}${scope}`
  const [draft, setDraft] = useState(EMPTY_DRAFT)
  const [ready, setReady] = useState(false)
  const [selectedId, setSelectedId] = useState('')
  const [targetId, setTargetId] = useState('')
  const [storageError, setStorageError] = useState('')
  const [connectionError, setConnectionError] = useState('')
  const selected = draft.nodes.find(({ id }) => id === selectedId)
  const targets = draft.nodes.filter((node) => node.id !== selectedId && !isTrigger(node)
    && !draft.edges.some(({ from, to }) => from === selectedId && to === node.id))
  const linked = draft.nodes.filter((node) => draft.edges.some(({ from, to }) => from === selectedId && to === node.id))
  const chosenTarget = targets.some(({ id }) => id === targetId) ? targetId : ''

  useEffect(() => {
    function load(stored: string | null) {
      const parsed = stored === null ? EMPTY_DRAFT : parseWorkflowDraft(stored)
      setDraft(parsed ?? EMPTY_DRAFT)
      setStorageError(parsed ? '' : 'Không đọc được bản nháp đã lưu trên trình duyệt.')
    }
    try {
      load(window.localStorage.getItem(storageKey))
    } catch {
      setStorageError('Trình duyệt không đọc được bộ nhớ bản nháp.')
    }
    setReady(true)

    function onStorage(event: StorageEvent) {
      if (event.storageArea === window.localStorage && event.key === storageKey) load(event.newValue)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [storageKey])

  function save(next: WorkflowDraft) {
    setDraft(next)
    setConnectionError('')
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next))
      setStorageError('')
    } catch {
      setStorageError('Chưa lưu được bản nháp vào trình duyệt. Anh có thể tải JSON khi sơ đồ hợp lệ.')
    }
  }

  function select(id: string) {
    setSelectedId(id)
    setTargetId('')
    setConnectionError('')
  }

  function add(kind: WorkflowNodeKind) {
    const node = createWorkflowNode(kind)
    save({ ...draft, nodes: [...draft.nodes, node] })
    select(node.id)
  }

  function connect() {
    try {
      save(addWorkflowEdge(draft, selectedId, chosenTarget))
      setTargetId('')
    } catch (error) {
      setConnectionError((error as Error).message)
    }
  }

  let exported: ReturnType<typeof buildWorkflowExport> | undefined
  let exportIssue = ''
  if (draft.appId || draft.name || draft.nodes.length) {
    try {
      exported = buildWorkflowExport(draft)
    } catch (error) {
      exportIssue = (error as Error).message
    }
  }

  function download() {
    if (!exported) return
    const blob = new Blob([JSON.stringify(exported.document, null, 2) + '\n'], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${exported.manifest.name}.json`
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }

  return (
    <div className={styles.editor}>
      <p className={styles.draftNotice}>
        Bản nháp: chỉ lưu trên trình duyệt này, không chạy trên hệ thống. Muốn chạy thật phải đóng gói vào mini-app và cài lại.
      </p>
      <Panel title="Bản nháp mini-app" className={styles.panel}>
        <div className={styles.meta}>
          <label className={styles.field}>
            ID mini-app
            <input autoComplete="off" spellCheck={false} maxLength={31} disabled={!ready} placeholder="tea-shop" value={draft.appId}
              onChange={(event) => save({ ...draft, appId: event.target.value })} />
          </label>
          <label className={styles.field}>
            Tên workflow
            <input autoComplete="off" spellCheck={false} maxLength={31} disabled={!ready} placeholder="nhac-can-bo" value={draft.name}
              onChange={(event) => save({ ...draft, name: event.target.value })} />
          </label>
          <Button disabled={!exported || !ready} onClick={download}><ArrowDownToLine size={17} aria-hidden="true" />Tải JSON</Button>
        </div>
        {storageError && <p className={styles.error} role="alert">{storageError}</p>}
        <p className={styles.hint} role="status">
          {ready ? (exportIssue || 'Bản nháp lưu trên trình duyệt này theo tài khoản và HTX.') : 'Đang đọc bản nháp…'}
        </p>
      </Panel>
      <div className={styles.workspace}>
        <Panel title="Sơ đồ" className={styles.panel}>
          <div className={styles.palette} role="group" aria-label="Thêm bước">
            {Object.entries(NODE_LABELS).map(([key, label]) => {
              const kind = key as WorkflowNodeKind
              const Icon = NODE_ICONS[kind]
              const existingTrigger = draft.nodes.some(isTrigger)
              return (
                <Button key={key} variant="secondary" size="sm"
                  disabled={!ready || draft.nodes.length >= MAX_NODES || (existingTrigger && (kind === 'webhook' || kind === 'schedule'))}
                  onClick={() => add(kind)}>
                  <Icon size={17} aria-hidden="true" /> {label}
                </Button>
              )
            })}
          </div>
          <WorkflowGraph draft={draft} selected={selected?.id} onSelect={select} />
        </Panel>
        <Panel title="Cấu hình bước" className={styles.panel}>
          <div id="workflow-inspector" className={styles.inspector}>
            {selected ? (
              <>
                <NodeSettings node={selected} onChange={(node) => save({
                  ...draft, nodes: draft.nodes.map((previous) => previous.id === node.id ? node : previous),
                })} />
                {selected.kind !== 'core' && (
                  <>
                    {targets.length > 0 && (
                      <div className={styles.connector}>
                        <label className={styles.field}>
                          Nối đến
                          <select value={chosenTarget} onChange={(event) => {
                            setTargetId(event.target.value)
                            setConnectionError('')
                          }}>
                            <option value="">Chọn bước</option>
                            {targets.map((target) => <option key={target.id} value={target.id}>{nodeTitle(draft, target)}</option>)}
                          </select>
                        </label>
                        <Button variant="secondary" onClick={connect} disabled={!chosenTarget}>
                          <Link2 size={17} aria-hidden="true" /> Nối bước
                        </Button>
                      </div>
                    )}
                    {connectionError && <p role="alert" className={styles.error}>{connectionError}</p>}
                    {linked.length > 0 && (
                      <ul className={styles.linkList} aria-label="Các bước đã nối">
                        {linked.map((target) => (
                          <li key={target.id}>
                            <Button variant="ghost" size="sm" onClick={() => save({
                              ...draft, edges: draft.edges.filter(({ from, to }) => from !== selectedId || to !== target.id),
                            })}>
                              Gỡ nối {nodeTitle(draft, target)}
                            </Button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                )}
                <Button variant="danger" size="sm" onClick={() => {
                  save(removeWorkflowNode(draft, selectedId))
                  select('')
                }}><Trash2 size={16} aria-hidden="true" /> Xóa bước</Button>
              </>
            ) : (
              <p className={styles.hint}>Chọn một bước trên sơ đồ để sửa hoặc nối sang bước khác.</p>
            )}
          </div>
        </Panel>
      </div>
      <Panel title="Đưa vào mini-app" className={styles.panel}>
        <div className={styles.instructions}>
          <p>Thêm tệp JSON và mục tương ứng trong <code>workflows</code> của <code>app.yaml</code>. Người vận hành chạy <code>./dxos validate &lt;thư-mục-mini-app&gt;</code> trước khi cài hoặc cập nhật mini-app để nạp và bật trên n8n.</p>
          <p>Workflow cơ bản yêu cầu Core 1.27.0 trở lên. Bước Chờ, chủ đề outbox và thao tác lõi cần Core 1.43.0 trở lên.</p>
          {draft.nodes.some((node) => node.kind === 'schedule') && draft.nodes.some((node) => node.kind === 'core') && (
            <p>Lịch gọi thao tác chăm sóc có thể chạy cho mọi HTX đã bật mini-app và tính năng chăm sóc sau khi triển khai.</p>
          )}
          {exported && (
            <pre aria-label="Mục manifest"><code>{JSON.stringify({ workflows: [exported.manifest] }, null, 2)}</code></pre>
          )}
        </div>
      </Panel>
    </div>
  )
}
