/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import fs from 'node:fs'
import path from 'node:path'

const SRC = path.resolve(__dirname, '../..')
const ALLOWED = [
  'application/agent/actions/ticket-void.action.ts',
  'application/agent/actions/settlement-payout.action.ts',
  'application/agent/actions/ledger-adjust.action.ts',
]

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === '__tests__' || entry.name === 'node_modules' ? [] : sources(full)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : []
  })
}

/** The grant is what lets a money use case write for an approved request: only the three money actions may make one. */
it('only the three money actions import money-grant', () => {
  const importers = sources(SRC)
    .filter((file) => !file.endsWith(path.join('actions', 'money-grant.ts')))
    .filter((file) => /from\s+['"][^'"]*money-grant['"]/.test(fs.readFileSync(file, 'utf8')))
    .map((file) => path.relative(SRC, file).split(path.sep).join('/'))
  expect(importers.sort()).toEqual([...ALLOWED].sort())
})
