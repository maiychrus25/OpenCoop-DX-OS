// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import fs from 'fs'
import path from 'path'

// Keeps a demo password from returning to the web source. Matching is structural (a password label followed by a
// value, or a password field set to a string literal), so this file holds no secret itself.
const SOURCE_ROOT = path.resolve(__dirname, '../..')
const RULES = [
  /Mật khẩu\s*:\s*\S/,
  /\bpassword\s*:\s*['"`][^'"`]/i,
]

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(full)
    return /\.(ts|tsx|js|jsx)$/.test(entry.name) ? [full] : []
  })
}

function hardCodedPasswordLocations(): string[] {
  return sourceFiles(SOURCE_ROOT).flatMap((file) =>
    fs
      .readFileSync(file, 'utf8')
      .normalize('NFC')
      .split('\n')
      .flatMap((line, index) =>
        RULES.some((rule) => rule.test(line)) ? [`${path.relative(SOURCE_ROOT, file)}:${index + 1}`] : [],
      ),
  )
}

describe('web source has no hard-coded demo password', () => {
  it('contains no password label followed by a value and no password field set to a string literal', () => {
    expect(hardCodedPasswordLocations()).toEqual([])
  })
})
