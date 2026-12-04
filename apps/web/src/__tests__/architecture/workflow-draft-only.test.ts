/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import fs from 'fs'
import path from 'path'

// WP12-03: a workflow draft cannot be published straight to the engine. The core has no editor, and nothing here imports, publishes or
// activates an n8n workflow: a workflow runs only when a mini-app that declares it is packaged and installed.
const SRC = path.join(process.cwd(), 'src')

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else out.push(full)
  }
  return out
}

// The union of every form the check has ever caught. Never narrow it: add a form here and a row to the self-test below.
const FORMS: Record<string, RegExp> = {
  // Contiguous: '/workflows/activate', '/workflows/bulk-activate', '/workflows/7/deactivate' (no slash needed before the verb).
  contiguous: /\/workflows\/[^\s'"`]*(activate|publish)/i,
  restPath: /\/rest\/workflows/i,
  apiV1Path: /\/api\/v1\/workflows/i,
  // Built by concatenation on one line: '/workflows/' + id + '/activate'.
  concatenatedOneLine: /\/workflows(\/|['"`])[^;\n]{0,120}\/(activate|deactivate|publish)\b/i,
  // The same concatenation split over two lines (this code base writes no semicolons, so one line break is allowed and no more).
  concatenatedTwoLines: /\/workflows(\/|['"`])[^\n]{0,120}\n[^\n]{0,120}\/(activate|deactivate|publish)\b/i,
  // The n8n command line: import:workflow or update:workflow with an activation flag.
  commandLine: /\b(import|update|publish):workflow\b[^\n]*--(active|activate|publish)\b/i,
}
const catches = (text: string) => Object.values(FORMS).some((re) => re.test(text))
/** The content check as it stood at 85d080d0 (one line, a slash before the verb): kept to show which rows only the union catches. */
const AT_85D080D0 = /\/workflows(\/|['"`])[^;\n]{0,120}\/(activate|deactivate|publish)\b/i

describe('workflows stay drafts', () => {
  test('no API route imports, publishes or activates an n8n workflow', () => {
    const routes = walk(path.join(SRC, 'app/api')).filter((f) => /route\.tsx?$/.test(f))
    expect(routes.length).toBeGreaterThan(50) // the walk really found the routes
    const offending = routes.map((f) => path.relative(SRC, f)).filter((f) => /workflow.*(publish|import|activate|update)|(publish|import|activate|update).*workflow/i.test(f))
    expect(offending).toEqual([])
  })

  test('no source calls the n8n REST workflows endpoint to activate, publish or import', () => {
    const sources = walk(SRC).filter((f) => /\.(ts|tsx)$/.test(f) && !f.includes(`${path.sep}__tests__${path.sep}`))
    const offending = sources.filter((f) => catches(fs.readFileSync(f, 'utf-8')))
    expect(offending.map((f) => path.relative(SRC, f))).toEqual([])
  })

  test('the check catches every form, and the rows only the union catches would pass the narrower check of 85d080d0', () => {
    const rows: [string, boolean][] = [
      // [row, caught by the narrower 85d080d0 pattern]
      ["fetch(base + '/workflows/' + id + '/activate')", true],
      ['`${base}/workflows/${id}/activate`', true],
      ["post('/workflows' + id + '/publish')", true],
      ["post(base + '/workflows/7/deactivate')", true],
      ["post(base + '/workflows/activate')", false],
      ["post(base + '/workflows/bulk-activate')", false],
      ["const url = base + '/workflows/' + id\n  + '/activate'", false],
      ['const url = `${base}/workflows/${id}`\n  + "/publish"', false],
      ['n8n import:workflow --input=draft.json --active=true', false],
      ['n8n update:workflow --id=3 --active=true', false],
      ["fetch('http://n8n/rest/workflows')", false],
      ["fetch('http://n8n/api/v1/workflows')", false], // only apiV1Path catches this one: deleting that pattern turns the row red
    ]
    for (const [row, atReview] of rows) {
      expect({ row, caught: catches(row) }).toEqual({ row, caught: true })
      expect({ row, narrower: AT_85D080D0.test(row) }).toEqual({ row, narrower: atReview })
    }
    for (const text of ['manifest.workflows.filter(w => w.on)', 'const workflows = apps.flatMap((a) => a.workflows)', "'GET /api/workflow-runs/workflows'", 'n8n import:workflow --input=draft.json']) {
      expect({ text, caught: catches(text) }).toEqual({ text, caught: false })
    }
  })

  test('the route-name check catches a verb-first and a verb-last route and not the run routes', () => {
    const named = (name: string) => /workflow.*(publish|import|activate|update)|(publish|import|activate|update).*workflow/i.test(name)
    for (const name of ['app/api/import-workflow/route.ts', 'app/api/update-workflow/route.ts', 'app/api/workflow-publish/route.ts', 'app/api/workflows/activate/route.ts']) expect(named(name)).toBe(true)
    expect(named('app/api/workflow-runs/[id]/triage/route.ts')).toBe(false)
  })

  test('the run routes only read manifests: the workflow-runs API names no n8n host and no write to workflows', () => {
    const files = walk(path.join(SRC, 'app/api/workflow-runs')).concat(walk(path.join(SRC, 'application/workflow-core')))
    for (const f of files) {
      const text = fs.readFileSync(f, 'utf-8')
      expect(text).not.toMatch(/https?:\/\/n8n|N8N_API|fetch\(/)
    }
  })
})
