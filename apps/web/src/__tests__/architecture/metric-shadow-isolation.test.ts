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
// The registry's own directories and its flag module: nothing outside them may import any of these.
const REGISTRY = ['application/metrics', 'domain/metrics', 'infrastructure/db/metrics', 'lib/flags/metric-shadow']

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(full)
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : []
  })
}

const inside = (rel: string) => REGISTRY.some((r) => rel === r || rel.startsWith(`${r}/`) || rel.startsWith(`${r}.`))

/** Whether the text of a file (at `file`, relative to src) imports the registry by alias, relative path, require or dynamic import. */
function importsRegistry(file: string, text: string): boolean {
  const specifiers = Array.from(text.matchAll(/(?:from|import|require)\s*\(?\s*['"]([^'"]+)['"]/g)).map((m) => m[1])
  return specifiers.some((spec) => {
    const rel = spec.startsWith('@/') ? spec.slice(2) : spec.startsWith('.') ? path.posix.normalize(path.posix.join(path.posix.dirname(file), spec)) : null
    return rel !== null && inside(rel)
  })
}

describe('the metric registry stays beside the Dashboard and A10', () => {
  it('is imported by nothing outside its own modules, by alias, relative path, require or dynamic import', () => {
    const importers = sourceFiles(SRC)
      .map((file) => path.relative(SRC, file).split(path.sep).join('/'))
      .filter((file) => !inside(file))
      .filter((file) => importsRegistry(file, fs.readFileSync(path.join(SRC, file), 'utf8')))
    expect(importers).toEqual([])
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
