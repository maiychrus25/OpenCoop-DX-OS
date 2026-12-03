/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import fs from 'node:fs'
import path from 'node:path'

// WP07-02: one rule decides the level of a document (effectiveDocumentLevel). A server reader that calls `levelOf` or compares a
// classification itself decides a level in its own way; this test lists the only places that may.
const SRC = path.resolve(__dirname, '../..')
const MAY_CALL_LEVEL_OF = new Set([
  'domain/document/document-classification.ts', // the definition
  'domain/document/effective-level.ts', // the one rule
  'components/features/document/DocumentView.tsx', // shows the default of a file that has no label, in the browser
])

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(full)
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : []
  })
}

describe('the level of a document', () => {
  test('is decided in one place: nothing else calls levelOf', () => {
    const callers = sourceFiles(SRC)
      .map((file) => path.relative(SRC, file).split(path.sep).join('/'))
      .filter((file) => /\blevelOf\s*\(/.test(fs.readFileSync(path.join(SRC, file), 'utf8')))
      .filter((file) => !MAY_CALL_LEVEL_OF.has(file))
    expect(callers).toEqual([])
  })

  test('the readers that sign, list, answer or tell go through effectiveFlatLevel (the stricter of the label and the adopting document)', () => {
    for (const file of ['lib/signable-documents.ts', 'application/chatbot/ChatbotUseCase.ts']) {
      expect(fs.readFileSync(path.join(SRC, file), 'utf8')).toContain('effectiveFlatLevel')
    }
  })

  test('the assistant writes no level comparison of its own', () => {
    const text = fs.readFileSync(path.join(SRC, 'application/chatbot/ChatbotUseCase.ts'), 'utf8')
    expect(text).not.toMatch(/[=!]==?\s*'(PUBLIC|INTERNAL|CONFIDENTIAL|SECRET)'/)
    expect(text).not.toMatch(/'(PUBLIC|INTERNAL|CONFIDENTIAL|SECRET)'\s*[=!]==?/)
    expect(text).not.toMatch(/\blevelOf\s*\(|effectiveDocumentLevel/)
  })

  // The loaders read the labels and the adopted levels, so whoever calls them decides a level; only the shared readers may.
  test.each([
    ['loadDocumentLabels', ['app/api/chatbot/route.ts', 'app/api/documents/route.ts', 'lib/signable-documents.ts', 'lib/api/document-lifecycle.ts', 'infrastructure/db/document/PrismaDocumentLabelRepository.ts']],
    ['loadAdoptedLevels', ['lib/signable-documents.ts', 'infrastructure/db/document/PrismaDocumentLifecycleRepository.ts']],
    ['loadAllAdoptedLevels', ['infrastructure/db/document/PrismaDocumentLifecycleRepository.ts', 'infrastructure/db/document/PrismaDocumentRagPhaseRepository.ts']],
  ])('%s is used only by %j', (name, allowed) => {
    const users = sourceFiles(SRC)
      .map((file) => path.relative(SRC, file).split(path.sep).join('/'))
      .filter((file) => new RegExp(`\\b${name}\\b`).test(fs.readFileSync(path.join(SRC, file), 'utf8')))
    expect(users.filter((file) => !allowed.includes(file))).toEqual([])
  })
})
