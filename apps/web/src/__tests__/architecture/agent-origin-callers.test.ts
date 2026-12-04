/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import fs from 'node:fs'
import path from 'node:path'

const SRC = path.resolve(__dirname, '../..')

// WP19-03 N11: a proposal with `origin: 'agent'` is the one a person must still approve, and the only code that may write it is
// behind an agent token. Nothing from the UI (a page, a server action, a session route) may add a fifth writer: a new one fails here
// until it is listed on purpose, with a route test that shows its 401 (internal-agent-no-token.test.ts).
const ALLOWED = [
  'app/api/internal/agent/proposals/route.ts',
  'application/agent/improvement/CreateImprovementUseCase.ts',
  'application/agent/strategy/CreateStrategyPlanUseCase.ts',
  'application/appbuilder/app-builder-services.ts',
]

/** An object-literal or assignment write of the agent origin; `origins: ['agent']` (what a kind accepts) and SQL filters are not writes. */
export function writesAgentOrigin(source: string): boolean {
  return /\borigin\s*:\s*(['"`])agent\1/.test(source) || /\borigin\s*=\s*(['"`])agent\1(?!\s*(?:AND|OR|\)))/.test(source.replace(/`[^`]*\bSELECT\b[^`]*`/gi, ''))
}

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === '__tests__' || entry.name === 'node_modules' ? [] : sources(full)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : []
  })
}

describe('writers of origin: agent', () => {
  it('origin: \'agent\' is written only by the four agent-token paths', () => {
    const writers = sources(SRC)
      .filter((file) => writesAgentOrigin(fs.readFileSync(file, 'utf8')))
      .map((file) => path.relative(SRC, file).split(path.sep).join('/'))
    expect(writers.sort()).toEqual([...ALLOWED].sort())
  })

  it('every writer is reached only through an agent-token route', () => {
    // The routes that call the writers must call requireAgentCaller before anything else; the use cases are not exported to a session route.
    const route = fs.readFileSync(path.join(SRC, 'app/api/internal/agent/proposals/route.ts'), 'utf8')
    expect(route.indexOf('requireAgentCaller(request)')).toBeGreaterThan(-1)
    expect(route.indexOf('requireAgentCaller(request)')).toBeLessThan(route.indexOf("origin: 'agent'"))
    const importers = sources(SRC)
      .filter((file) => !file.startsWith(path.join(SRC, 'app/api/internal/')))
      .filter((file) => /from\s+['"][^'"]*(CreateImprovementUseCase|CreateStrategyPlanUseCase)['"]/.test(fs.readFileSync(file, 'utf8')))
      .filter((file) => !/application[\\/]agent[\\/](improvement|strategy)[\\/]/.test(file))
      .map((file) => path.relative(SRC, file).split(path.sep).join('/'))
    expect(importers).toEqual([])
  })

  describe('self-test of the scanner', () => {
    it('flags a fabricated write', () => {
      expect(writesAgentOrigin("await repo.create({ htxCode, origin: 'agent', kind })")).toBe(true)
      expect(writesAgentOrigin('const origin = "agent"')).toBe(true)
    })
    it('does not flag what only reads or declares the origin', () => {
      expect(writesAgentOrigin("origins: ['agent']")).toBe(false)
      expect(writesAgentOrigin("const rows = await sql`SELECT id FROM t WHERE origin = 'agent' AND status = 'x'`")).toBe(false)
      expect(writesAgentOrigin("origin: 'user'")).toBe(false)
    })
  })
})
