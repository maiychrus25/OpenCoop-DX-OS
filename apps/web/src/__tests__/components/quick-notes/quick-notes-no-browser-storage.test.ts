// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import fs from 'fs'
import path from 'path'

// Nothing typed is kept in the browser: a draft, a label, a task title or a filter lives in React state only.
const FEATURE_DIR = path.resolve(__dirname, '../../../components/features/quick-notes')
const PAGE_DIRS = ['manager', 'officer', 'accountant'].map((role) => path.resolve(__dirname, `../../../app/${role}/notes`))
const STORAGE = /localStorage|sessionStorage|indexedDB|document\.cookie|\bcaches\b/

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir).map((name) => path.join(dir, name)).filter((file) => /\.(ts|tsx|css)$/.test(file))
}

test('the quick-notes screen and its pages never touch browser storage', () => {
  const files = [...sourceFiles(FEATURE_DIR), ...PAGE_DIRS.flatMap((dir) => sourceFiles(dir))]
  expect(files.length).toBeGreaterThan(5)
  for (const file of files) {
    expect({ file, touchesStorage: STORAGE.test(fs.readFileSync(file, 'utf8')) }).toEqual({ file, touchesStorage: false })
  }
})
