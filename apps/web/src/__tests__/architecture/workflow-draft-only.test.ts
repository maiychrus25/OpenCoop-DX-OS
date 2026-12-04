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

const NEAR = /\/workflows(\/|['"`])[^;\n]{0,120}\/(activate|deactivate|publish)\b/i

describe('workflows stay drafts', () => {
  test('no API route imports, publishes or activates an n8n workflow', () => {
    const routes = walk(path.join(SRC, 'app/api')).filter((f) => /route\.tsx?$/.test(f))
    expect(routes.length).toBeGreaterThan(50) // the walk really found the routes
    const offending = routes.map((f) => path.relative(SRC, f)).filter((f) => /workflow.*(publish|import|activate|update)|(publish|import|activate|update).*workflow/i.test(f))
    expect(offending).toEqual([])
  })

  test('no source calls the n8n REST workflows endpoint to activate, publish or import', () => {
    const sources = walk(SRC).filter((f) => /\.(ts|tsx)$/.test(f) && !f.includes(`${path.sep}__tests__${path.sep}`))
    const offending = sources.filter((f) => {
      const text = fs.readFileSync(f, 'utf-8')
      // A URL may be built by concatenation ('/workflows/' + id + '/activate'): a workflows path piece and an activate or publish path piece in one statement.
      return NEAR.test(text) || /\/rest\/workflows/i.test(text) || /\/api\/v1\/workflows/i.test(text)
    })
    expect(offending.map((f) => path.relative(SRC, f))).toEqual([])
  })

  test('the check itself catches a URL built by concatenation and a verb-first route name (a self-test of the patterns)', () => {
    const catches = (text: string) => NEAR.test(text)
    expect(catches(`fetch(base + '/workflows/' + id + '/activate')`)).toBe(true)
    expect(catches('`${base}/workflows/${id}/activate`')).toBe(true)
    expect(catches("post('/workflows' + id + '/publish')")).toBe(true)
    expect(catches("manifest.workflows.filter(w => w.on)")).toBe(false)
    for (const name of ['app/api/import-workflow/route.ts', 'app/api/update-workflow/route.ts', 'app/api/workflow-publish/route.ts', 'app/api/workflows/activate/route.ts']) {
      expect(/workflow.*(publish|import|activate|update)|(publish|import|activate|update).*workflow/i.test(name)).toBe(true)
    }
    expect(/workflow.*(publish|import|activate|update)|(publish|import|activate|update).*workflow/i.test('app/api/workflow-runs/[id]/triage/route.ts')).toBe(false)
  })

  test('the run routes only read manifests: the workflow-runs API names no n8n host and no write to workflows', () => {
    const files = walk(path.join(SRC, 'app/api/workflow-runs')).concat(walk(path.join(SRC, 'application/workflow-core')))
    for (const f of files) {
      const text = fs.readFileSync(f, 'utf-8')
      expect(text).not.toMatch(/https?:\/\/n8n|N8N_API|fetch\(/)
    }
  })
})
