// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// Turns red when the draft editor gains any network path (a fetch, a server action, a POST), since the banner says the draft never leaves the browser.
const folder = join(__dirname, '../../app/manager/ai/workflows')
const knownFiles = ['WorkflowEditor.module.css', 'WorkflowEditor.tsx', 'page.tsx', 'workflow-draft.ts']
const networkPatterns = [/\bfetch\(/, /\baxios\b/, /XMLHttpRequest/, /sendBeacon/, /['"]use server['"]/]
// The n8n export in workflow-draft.ts writes `method: 'POST'` into the downloaded JSON document; that is not a request.
const exportedPostNodes: Record<string, number> = { 'workflow-draft.ts': 1 }

it('keeps the workflow draft editor free of network calls and lists every file it checks', () => {
  expect(readdirSync(folder).sort()).toEqual([...knownFiles].sort())

  for (const file of knownFiles.filter((name) => /\.tsx?$/.test(name))) {
    const source = readFileSync(join(folder, file), 'utf8')
    for (const pattern of networkPatterns) expect({ file, found: pattern.test(source) }).toEqual({ file, found: false })
    const posts = source.split("method: 'POST'").length - 1
    expect({ file, posts }).toEqual({ file, posts: exportedPostNodes[file] ?? 0 })
  }
})
