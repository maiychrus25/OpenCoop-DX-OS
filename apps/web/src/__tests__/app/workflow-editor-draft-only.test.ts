// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// Catches, in the editor's own files: the request families fetch, axios, XMLHttpRequest, sendBeacon, WebSocket, EventSource, new Image, window/document location or open, and location.assign/replace/href, a form action, a server action, a dynamic import or require, and POST outside the one exported n8n node; plus any new import specifier.
// Does not catch: a network path of another shape (for example a new request API not in this list), and what an allowed import does inside its own module (for example requireTenant in lib/api/tenant), because only the text of these files and their direct import specifiers is read.
const folder = join(__dirname, '../../app/manager/ai/workflows')
const knownFiles = ['WorkflowEditor.module.css', 'WorkflowEditor.tsx', 'page.tsx', 'workflow-draft.ts']
const importSpecifiers: Record<string, string[]> = {
  'WorkflowEditor.tsx': ['react', 'lucide-react', '@/components/ui/Button', '@/components/ui/Panel', './workflow-draft', './WorkflowEditor.module.css'],
  'page.tsx': ['node:crypto', 'lucide-react', 'next/navigation', '@/components/features/agent/AgentNavigation', '@/components/ui/PageHeader', '@/lib/api/tenant', './WorkflowEditor'],
  'workflow-draft.ts': ['zod', '@/domain/workflow-core/ops'],
}
const networkPatterns = [
  /\bfetch\s*\(/, /\baxios\b/, /XMLHttpRequest/, /sendBeacon/, /\bWebSocket\b/, /\bEventSource\b/,
  /[Aa]ction\s*=/, /['"]use server['"]/, /\bimport\s*\(/, /\brequire\s*\(/,
  /\bnew\s+Image\b/, /\b(?:window|globalThis|self|document)\s*\.\s*(?:location|open)\b|\blocation\s*\.\s*(?:assign|replace|href)\b/,
]
// The n8n export in workflow-draft.ts writes `method: 'POST'` into the downloaded JSON document; that is not a request.
const exportedPostNodes: Record<string, number> = { 'workflow-draft.ts': 1 }

function specifiersOf(source: string) {
  const found: string[] = []
  for (const match of Array.from(source.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g))) {
    found.push(match[1] ?? match[2])
  }
  return found
}

it('keeps the workflow draft editor free of network paths and pins every import of its files', () => {
  expect(readdirSync(folder).sort()).toEqual([...knownFiles].sort())

  for (const file of knownFiles) {
    const source = readFileSync(join(folder, file), 'utf8')
    if (file in importSpecifiers) expect({ file, imports: specifiersOf(source) }).toEqual({ file, imports: importSpecifiers[file] })
    if (!/\.tsx?$/.test(file)) continue
    for (const pattern of networkPatterns) expect({ file, pattern: String(pattern), found: pattern.test(source) }).toEqual({ file, pattern: String(pattern), found: false })
    const posts = source.split("method: 'POST'").length - 1
    expect({ file, posts }).toEqual({ file, posts: exportedPostNodes[file] ?? 0 })
  }
})
