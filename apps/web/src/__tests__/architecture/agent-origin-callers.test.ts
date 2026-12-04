/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import fs from 'node:fs'
import path from 'node:path'

const SRC = path.resolve(__dirname, '../..')

// What this scanner still cannot see: an origin passed as a variable or spread into the object (`origin` taken from a parameter, `...input`),
// and any code outside apps/web/src (the Python agent never writes the column itself; it goes through the internal route). The column
// default is covered by the second list below: `platform.agent_proposals.origin` is `DEFAULT 'agent'`, so a raw INSERT that leaves
// the column out would write the agent origin without any literal in the source.
// WP19-03 N11: a proposal with `origin: 'agent'` is the one a person must still approve, and the only code that may write it is
// behind an agent token. Nothing from the UI (a page, a server action, a session route) may add a fifth writer: a new one fails here
// until it is listed on purpose, with a route test that shows its 401 (internal-agent-no-token.test.ts).
const ALLOWED = [
  'app/api/internal/agent/proposals/route.ts',
  'application/agent/improvement/CreateImprovementUseCase.ts',
  'application/agent/strategy/CreateStrategyPlanUseCase.ts',
  'application/appbuilder/app-builder-services.ts',
]

// The files that insert into platform.agent_proposals (raw SQL or a Prisma model call). Only the repository, which takes `origin` from its input.
const INSERTERS = ['infrastructure/db/agent/PrismaProposalRepository.ts']
// The only files that may import the app-builder agent service (the writer); the user routes import `appRequestIntake` from the same module.
const APP_BUILDER_WRITER_DIR = 'app/api/internal/agent/'

export function insertsAgentProposals(source: string): boolean {
  return /INSERT\s+INTO\s+(?:platform\.)?agent_proposals\b/i.test(source) || /\.agentProposal\.(?:create|createMany|upsert)\(/.test(source)
}

export function importsSymbol(source: string, symbol: string): boolean {
  return new RegExp(`import\\s*(?:type\\s*)?\\{[^}]*\\b${symbol}\\b[^}]*\\}\\s*from`).test(source)
}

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

  it('only the proposal repository inserts into agent_proposals', () => {
    const inserters = sources(SRC)
      .filter((file) => insertsAgentProposals(fs.readFileSync(file, 'utf8')))
      .map((file) => path.relative(SRC, file).split(path.sep).join('/'))
    expect(inserters.sort()).toEqual([...INSERTERS].sort())
  })

  it('appBuilderAgentService is imported only by the internal agent routes', () => {
    const importers = sources(SRC)
      .filter((file) => importsSymbol(fs.readFileSync(file, 'utf8'), 'appBuilderAgentService'))
      .map((file) => path.relative(SRC, file).split(path.sep).join('/'))
      .filter((file) => file !== 'application/appbuilder/app-builder-services.ts')
    expect(importers.length).toBeGreaterThan(0)
    expect(importers.filter((file) => !file.startsWith(APP_BUILDER_WRITER_DIR))).toEqual([])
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
    it('flags a fabricated insert and a fabricated import of the app-builder writer', () => {
      expect(insertsAgentProposals('await tx.$executeRaw`INSERT INTO platform.agent_proposals (htx_code) VALUES (${h})`')).toBe(true)
      expect(insertsAgentProposals('await prisma.agentProposal.create({ data })')).toBe(true)
      expect(importsSymbol("import { appBuilderAgentService } from '@/application/appbuilder/app-builder-services'", 'appBuilderAgentService')).toBe(true)
      expect(importsSymbol("import { appRequestIntake, appBuilderAgentService } from '@/x'", 'appBuilderAgentService')).toBe(true)
    })
    it('does not flag a read or the user-side import', () => {
      expect(insertsAgentProposals('SELECT * FROM platform.agent_proposals')).toBe(false)
      expect(importsSymbol("import { appRequestIntake } from '@/application/appbuilder/app-builder-services'", 'appBuilderAgentService')).toBe(false)
    })
    it('does not flag what only reads or declares the origin', () => {
      expect(writesAgentOrigin("origins: ['agent']")).toBe(false)
      expect(writesAgentOrigin("const rows = await sql`SELECT id FROM t WHERE origin = 'agent' AND status = 'x'`")).toBe(false)
      expect(writesAgentOrigin("origin: 'user'")).toBe(false)
    })
  })
})
