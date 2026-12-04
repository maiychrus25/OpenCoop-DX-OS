/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DirectorBoardUseCase } from '@/application/board/DirectorBoardUseCase'
import { computeMetrics, type ImprovementStats } from '@/application/agent/improvement/improvement-metrics'
import type { BoardSource } from '@/domain/board/ports/BoardSource'

jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }))

// PO decision 2026-12-04, item 11: the registry runs in shadow. No Dashboard reader and no A10 reader may use it, and
// their values do not move with DXOS_METRIC_SHADOW.

const SRC = path.resolve(__dirname, '..', '..')
const ON_TIME_ID = 'period_closed_on_time_rate'
// The registry's own directories and its flag module: nothing outside them may import any of these.
const REGISTRY = ['application/metrics', 'domain/metrics', 'infrastructure/db/metrics', 'lib/flags/metric-shadow']

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(full)
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : []
  })
}

function pythonFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === '__pycache__' ? [] : pythonFiles(full)
    return entry.name.endsWith('.py') ? [full] : []
  })
}

const inside = (rel: string) => REGISTRY.some((r) => rel === r || rel.startsWith(`${r}/`) || rel.startsWith(`${r}.`))

// The only files outside the registry that may import it: the two manager-only routes and the agent's daily route, all behind the shadow flag. Nothing else, ever.
const MANAGER_ROUTES = ['app/api/metrics/snapshots/route.ts', 'app/api/metrics/reconciliation/route.ts']
const AGENT_ROUTE = 'app/api/internal/agent/metrics/snapshots/route.ts'
// The data quality queue routes (WP17-02): they import the flag module only, check it first, and let each role in as the queue rules say.
const DQ_ROUTES = ['app/api/data-quality/issues/route.ts', 'app/api/data-quality/issues/[id]/acknowledge/route.ts', 'app/api/data-quality/issues/[id]/resolve/route.ts']
// The manager's queue page (WP17-02 screen): it imports the flag module and checks it before the tenant.
const DQ_PAGE = 'app/manager/data-quality/issues/page.tsx'
const ENTRY_POINTS = [...MANAGER_ROUTES, AGENT_ROUTE, ...DQ_ROUTES, DQ_PAGE]
// WP17-03 read doors (any of the three human roles for people, the agent token for the agent): the flag first, then the session or the token.
const READ_ROUTE = 'app/api/metrics/figures/route.ts'
const AGENT_READ_ROUTE = 'app/api/internal/agent/metrics/figures/route.ts'
// Wave 5 F1: the manager-only data-quality page reads the registry through the same use case; no menu or board links to it.
const DATA_QUALITY_PAGE = 'app/manager/data-quality/page.tsx'
const READ_ENTRY_POINTS = [READ_ROUTE, AGENT_READ_ROUTE, DATA_QUALITY_PAGE]

/** Where an agent's or a goal's code lives, under `srcRoot` (and the Python agent under `platformAgent`): the files that must not name the on-time rate. */
function agentFiles(srcRoot: string, platformAgent: string | null): string[] {
  const dirs = ['application/agent', 'domain/agent', 'infrastructure/db/agent', 'app/api/internal/agent', 'components/features/agent'].map((d) => path.join(srcRoot, d))
  return Array.from(new Set([
    ...dirs.filter((d) => fs.existsSync(d)).flatMap((d) => sourceFiles(d)),
    ...(platformAgent && fs.existsSync(platformAgent) ? pythonFiles(platformAgent) : []),
    // A goal list wherever it lives, found by its name and the module that builds it.
    ...sourceFiles(srcRoot).filter((f) => /GOAL_DEFS|goal-sources/.test(fs.readFileSync(f, 'utf8'))),
  ]))
}

/** Whether the text of a file (at `file`, relative to src) imports the registry by alias, relative path, require or dynamic import. */
function importsRegistry(file: string, text: string): boolean {
  const specifiers = Array.from(text.matchAll(/(?:from|import|require)\s*\(?\s*['"]([^'"]+)['"]/g)).map((m) => m[1])
  return specifiers.some((spec) => {
    const rel = spec.startsWith('@/') ? spec.slice(2) : spec.startsWith('.') ? path.posix.normalize(path.posix.join(path.posix.dirname(file), spec)) : null
    return rel !== null && inside(rel)
  })
}

describe('the metric registry stays beside the Dashboard and A10', () => {
  const outsideImporters = () => sourceFiles(SRC)
    .map((file) => path.relative(SRC, file).split(path.sep).join('/'))
    .filter((file) => !inside(file))
    .filter((file) => importsRegistry(file, fs.readFileSync(path.join(SRC, file), 'utf8')))

  it('is imported by nothing outside its own modules but the three shadow routes, by alias, relative path, require or dynamic import', () => {
    expect(outsideImporters().filter((file) => !ENTRY_POINTS.includes(file) && !READ_ENTRY_POINTS.includes(file))).toEqual([])
  })

  it('has the shadow routes in place, behind the flag: the manager ones for managers only, the agent one for the agent token only', () => {
    expect(outsideImporters().sort()).toEqual([...ENTRY_POINTS, ...READ_ENTRY_POINTS].sort())
    for (const route of MANAGER_ROUTES) {
      const text = fs.readFileSync(path.join(SRC, route), 'utf8')
      expect(text).toContain('isMetricShadowEnabled()')
      expect(text).toContain("requireRole(tenant, 'manager')")
      // The flag is read before the session, so the answer with the flag off does not depend on who asks.
      expect(text.indexOf('isMetricShadowEnabled()')).toBeLessThan(text.indexOf('requireTenant()'))
    }
    const agent = fs.readFileSync(path.join(SRC, AGENT_ROUTE), 'utf8')
    expect(agent).toContain('requireAgentCaller(request)')
    expect(agent.indexOf('isMetricShadowEnabled()')).toBeGreaterThanOrEqual(0)
    expect(agent.indexOf('isMetricShadowEnabled()')).toBeLessThan(agent.indexOf('requireAgentCaller(request)'))
    // The cooperative comes from the token alone.
    expect(agent).toContain('findByCode(caller.htxCode)')
    expect(agent).not.toMatch(/body\.(htx|htxCode|htx_code|htx_profile_id)/)
  })

  it('has the two read doors behind the flag: the flag before the session or the token, the cooperative from the session or the token, and the one use case', () => {
    const people = fs.readFileSync(path.join(SRC, READ_ROUTE), 'utf8')
    expect(people.indexOf('isMetricShadowEnabled()')).toBeGreaterThanOrEqual(0)
    expect(people.indexOf('isMetricShadowEnabled()')).toBeLessThan(people.indexOf('requireTenant()'))
    expect(people).toContain("requireRole(tenant, 'manager', 'accountant', 'officer')")
    expect(people).toContain('tenant.htxProfileId')
    const agent = fs.readFileSync(path.join(SRC, AGENT_READ_ROUTE), 'utf8')
    expect(agent.indexOf('isMetricShadowEnabled()')).toBeGreaterThanOrEqual(0)
    expect(agent.indexOf('isMetricShadowEnabled()')).toBeLessThan(agent.indexOf('requireAgentCaller(request)'))
    expect(agent).toContain('findByCode(caller.htxCode)')
    expect(agent).toContain("'agent'")
    for (const text of [people, agent]) {
      expect(text).toContain('new ReadMetricFigureUseCase(')
      expect(text).not.toMatch(/params\.get\('(htx|htxCode|htx_code|htx_profile_id)'\)/)
    }
  })

  it('has the data quality routes check the flag before the session, and take the cooperative from the session alone', () => {
    for (const route of DQ_ROUTES) {
      const text = fs.readFileSync(path.join(SRC, route), 'utf8')
      expect(text.indexOf('isMetricShadowEnabled()')).toBeGreaterThanOrEqual(0)
      expect(text.indexOf('isMetricShadowEnabled()')).toBeLessThan(text.indexOf('requireTenant()'))
      expect(text).toContain('tenant.htxProfileId')
      expect(text).not.toMatch(/searchParams\.get\(['"](htx|htx_code|htx_profile_id)|body\.(htx|htxCode|htx_code|htx_profile_id)/)
    }
  })

  // PO decision 2026-12-04, item 8: K = 3 days and a baseline first. The metric must not be a goal or an agent's input yet.
  it('names period_closed_on_time_rate in no goal list, no agent module and no agent code of the platform', () => {
    const root = path.resolve(SRC, '..', '..', '..')
    const files = agentFiles(SRC, path.join(root, 'platform', 'agent'))
    expect(files.length).toBeGreaterThan(0)
    // The agent UI is among the files looked at.
    expect(files.some((f) => f.includes(`${path.sep}components${path.sep}features${path.sep}agent${path.sep}`))).toBe(true)
    expect(files.filter((f) => fs.readFileSync(f, 'utf8').includes(ON_TIME_ID)).map((f) => path.relative(root, f))).toEqual([])
  })

  it('can fail: the real file-set builder finds the id in a planted file of an agent directory, of the agent UI, of the Python agent and of a goal list', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'metric-goal-'))
    try {
      const plant = (rel: string, text: string) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text) }
      const named = `export const GOAL = { key: '${ON_TIME_ID}' }\n`
      plant('src/application/agent/goal.ts', named)
      plant('src/components/features/agent/Panel.tsx', named)
      plant('src/lib/other/goals.ts', `export const GOAL_DEFS = [{ key: '${ON_TIME_ID}' }]\n`)
      plant('py/job.py', `KEY = "${ON_TIME_ID}"\n`)
      plant('src/application/board/Clean.ts', 'export const x = 1\n')
      const naming = agentFiles(path.join(dir, 'src'), path.join(dir, 'py')).filter((f) => fs.readFileSync(f, 'utf8').includes(ON_TIME_ID)).map((f) => path.relative(dir, f).split(path.sep).join('/')).sort()
      expect(naming).toEqual(['py/job.py', 'src/application/agent/goal.ts', 'src/components/features/agent/Panel.tsx', 'src/lib/other/goals.ts'])
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('can fail: it sees every way of importing the registry, in strings and in a file of a temporary directory', () => {
    const board = 'application/board/X.ts'
    expect(importsRegistry(board, "import { MetricReader } from '@/application/metrics/MetricReader'")).toBe(true)
    expect(importsRegistry(board, "import { c } from '../../domain/metrics/catalog'")).toBe(true)
    expect(importsRegistry('application/agent/improvement/Y.ts', "import { c } from '../../metrics/MetricReader'")).toBe(true)
    expect(importsRegistry(board, "const c = require('@/infrastructure/db/metrics/PrismaMetricSource')")).toBe(true)
    expect(importsRegistry(board, "const flag = await import('@/lib/flags/metric-shadow')")).toBe(true)
    expect(importsRegistry(board, "import { isMetricShadowEnabled } from '../../lib/flags/metric-shadow'")).toBe(true)
    // Not the registry: modules whose names start alike, and the board's own imports.
    expect(importsRegistry(board, "import { x } from '@/domain/metrics-other/x'")).toBe(false)
    expect(importsRegistry(board, "import { x } from '@/lib/flags/data-lifecycle'")).toBe(false)
    expect(importsRegistry(board, "import { x } from './views'")).toBe(false)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'metric-shadow-'))
    try {
      const temp = path.join(dir, 'Z.ts')
      fs.writeFileSync(temp, "import { MetricReader } from '@/application/metrics/MetricReader'\n")
      expect(importsRegistry('application/board/Z.ts', fs.readFileSync(temp, 'utf8'))).toBe(true)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  const B = BigInt
  const board: BoardSource = {
    leafBetween: async () => ({ net_kg: 62, amount_vnd: B(620000), tickets: 4 }),
    prices: async () => ({ published: false, grades: [] }),
    payable: async () => ({ unpaid_lines_vnd: B(400000), unsettled_leaf_vnd: B(670000), unsettled_advances_vnd: B(100000) }),
    dryStock: async () => [],
    parcelsInWithdrawal: async () => 0,
    outOfBandBatchesSince: async () => 0,
    openBatchesOnOrBefore: async () => 0,
    stockRowsOnOrBefore: async () => 0,
    draftPeriods: async () => [],
    unpaidLinesClosedBefore: async () => 0,
    receivables: async () => ({ outstanding_vnd: '0', overdue_count: 0, overdue_vnd: '0', partners: [] }),
  }
  const stats: ImprovementStats = {
    proposalStats: [{ agent: 'field-watch', kind: 'notification.internal', template: 'sensor_silent', approved: 1, rejected: 6, expired: 0, medianWaitHours: 3.5 }],
    journalReview: { reviewed: 30, returnedMissingInfo: 14 },
    campaignGoals: [],
    medianWaitHours: 26,
  }
  const keys = ['reject_rate:field-watch:sensor_silent', 'journal_missing_info_rate', 'median_wait_hours']
  const withFlag = async (value: string | undefined) => {
    const before = process.env.DXOS_METRIC_SHADOW
    if (value === undefined) delete process.env.DXOS_METRIC_SHADOW
    else process.env.DXOS_METRIC_SHADOW = value
    try {
      return { board: await new DirectorBoardUseCase(board).read('htx-1', new Date('2026-11-28T03:00:00Z'), 'manager'), a10: computeMetrics(keys, stats) }
    } finally {
      if (before === undefined) delete process.env.DXOS_METRIC_SHADOW
      else process.env.DXOS_METRIC_SHADOW = before
    }
  }

  it('gives the same board block, payable total and A10 values with the shadow flag on and off', async () => {
    const off = await withFlag(undefined)
    const on = await withFlag('1')
    expect(on).toEqual(off)
    expect(off.board.payable).toEqual({ unpaid_lines_vnd: '400000', unsettled_leaf_vnd: '670000', unsettled_advances_vnd: '100000', total_vnd: '970000' })
    expect(off.a10['reject_rate:field-watch:sensor_silent']).toBe(6 / 7)
  })
})
