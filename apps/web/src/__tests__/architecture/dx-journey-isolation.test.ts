/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import fs from 'node:fs'
import path from 'node:path'

// WP10-02: the DX Journey is neutral (no tea pack), never installs or enables an app, never reads the metric registry (it runs in shadow only)
// and never calls a model. Checked on what its files import, and on the one table that holds app enablements.

const SRC = path.resolve(__dirname, '..', '..')
const DIRS = ['domain/dx-journey', 'application/dx-journey', 'infrastructure/db/dx-journey', 'app/api/dx-journey']
const FILES = ['lib/flags/dx-journey.ts']

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? sourceFiles(full) : /\.(ts|tsx)$/.test(entry.name) ? [full] : []
  })
}

const files = [...DIRS.flatMap((d) => sourceFiles(path.join(SRC, d))), ...FILES.map((f) => path.join(SRC, f))]
const importsOf = (file: string) => Array.from(fs.readFileSync(file, 'utf8').matchAll(/(?:from|require\()\s*['"]([^'"]+)['"]/g), (m) => m[1])

const FORBIDDEN: [string, RegExp][] = [
  ['a tea pack', /(^|\/)(tea|hpdi-maturity|HpdiMaturity|packs)(\/|$|[A-Za-z.-])/],
  ['app install or enable code', /app-store|AppStore|appbuilder|AppBuild|apps\/|app-enablement|install/i],
  ['the metric registry', /(^|\/)(metrics|metric-shadow)(\/|$)|MetricRegistry/],
  ['a model client', /(^|\/)(ai|llm|chatbot)(\/|$)|anthropic|openai|ModelClient|external-llm|ForecastUseCase/i],
]

describe('DX Journey isolation', () => {
  it('has files to check', () => {
    expect(files.length).toBeGreaterThanOrEqual(7)
  })

  it.each(FORBIDDEN)('no journey file imports %s', (_what, pattern) => {
    const offenders = files.flatMap((f) => importsOf(f).filter((i) => pattern.test(i)).map((i) => `${path.relative(SRC, f)} -> ${i}`))
    expect(offenders).toEqual([])
  })

  it('no journey file mentions the app enablement table', () => {
    const offenders = files.filter((f) => /app_enablements/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(SRC, f))
    expect(offenders).toEqual([])
  })
})
