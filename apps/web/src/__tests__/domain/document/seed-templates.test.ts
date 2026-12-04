/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import manifest from '@/domain/document/seed-template-manifest.json'
import { isSeedTemplate, seedPathOf } from '@/domain/document/seed-templates'

const ROOT = path.resolve(__dirname, '../../../../../../docs/templates/para-tea-cooperative')
const CATEGORY: Record<string, string> = { '1-projects': 'Projects', '2-areas': 'Areas', '3-resources': 'Resources', '4-archives': 'Archives' }

function walk(dir: string, out: Record<string, string> = {}): Record<string, string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) { walk(full, out); continue }
    const rel = path.relative(ROOT, full).split(path.sep)
    if (!CATEGORY[rel[0]] || !['.md', '.csv'].includes(path.extname(entry.name))) continue
    out[[CATEGORY[rel[0]], ...rel.slice(1)].join('/')] = createHash('sha256').update(readFileSync(full)).digest('hex')
  }
  return out
}

describe('seed template manifest', () => {
  test('matches docs/templates/para-tea-cooperative (rebuild it when a template changes)', () => {
    expect(manifest).toEqual(walk(ROOT))
  })

  test('a seed is matched by path and content, with or without the uuid prefix', () => {
    const [seedPath, sha] = Object.entries(manifest)[0]
    const name = seedPath.split('/').pop()!
    const key = `para/TC/${seedPath.slice(0, -name.length)}0b6f6a5e-1111-4222-8333-444455556666-${name}`
    expect(seedPathOf(key, 'TC')).toBe(seedPath)
    expect(isSeedTemplate(seedPath, sha)).toBe(true)
    expect(isSeedTemplate(seedPath, 'f'.repeat(64))).toBe(false)
    expect(isSeedTemplate(null, sha)).toBe(false)
    expect(seedPathOf(key, 'LB')).toBeNull()
  })
})
