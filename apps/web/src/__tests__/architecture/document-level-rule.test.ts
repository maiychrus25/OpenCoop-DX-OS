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

  // Where a level name is written out, a reader decides a level on its own. Only these files may name one:
  //   rag-scope.ts, effective-level.ts, document-classification.ts: the rules themselves.
  //   domain/export/tenant-export-bundle.ts: WP07-03 export verifier with its own sensitivity names (RESTRICTED) and role rule; a second rule, to be brought onto effective-level.ts before the export reads stored documents (open point in TechLead-rulings-2026-12-04.md).
  // Comments are not code and are skipped; a quote of either kind, in `includes`, `case`, `===` or SQL `IN (...)`, counts.
  const MAY_NAME_A_LEVEL = new Set(['domain/document/rag-scope.ts', 'domain/document/effective-level.ts', 'domain/document/document-classification.ts', 'domain/export/tenant-export-bundle.ts'])
  const code = (file: string) => fs.readFileSync(path.join(SRC, file), 'utf8').split('\n').filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line)).join('\n')
  const rel = (file: string) => path.relative(SRC, file).split(path.sep).join('/')

  test('no reader writes a level name in quotes, in code or in SQL', () => {
    const offenders = sourceFiles(SRC).map(rel)
      .filter((file) => /^(application|infrastructure|lib|app|domain)\//.test(file) && !MAY_NAME_A_LEVEL.has(file))
      .filter((file) => /['"](PUBLIC|INTERNAL|CONFIDENTIAL|SECRET)['"]/.test(code(file)))
    expect(offenders).toEqual([])
  })

  // core.document_labels is read by the label repository, and by the count of labelled flat files for a phase change (it asks the rule
  // for the levels). Nobody else reads the table or the Prisma model.
  test('the label table and model are touched only by the label repository and the phase repository', () => {
    const allowed = ['infrastructure/db/document/PrismaDocumentLabelRepository.ts', 'infrastructure/db/document/PrismaDocumentRagPhaseRepository.ts']
    const users = sourceFiles(SRC).map(rel).filter((file) => /\bdocumentLabel\.|\bdocument_labels\b/.test(code(file)))
    expect(users.filter((file) => !allowed.includes(file))).toEqual([])
  })

  // PO decision 2026-12-04: from phase B the assistant reads the document lifecycle only. The phase behaviour itself is guarded by the chatbot tests
  // (`store.listDocuments` is never called in B and C); this test is structural: the flat tree is walked in one file, and only the files below may
  // list or read flat objects at all, so a new reader that builds model context from the flat tree cannot appear unnoticed. The line-shaped regex
  // of the first version was removed: it broke on a harmless reformat and said nothing about a reader elsewhere.
  test('the flat tree is walked by one file, and only the listed files list or read flat objects', () => {
    const files = sourceFiles(SRC).map(rel)
    expect(files.filter((file) => /\bcollectFiles\b/.test(code(file)))).toEqual(['application/chatbot/ChatbotUseCase.ts'])
    const MAY_LIST_OR_READ = new Set([
      'application/chatbot/ChatbotUseCase.ts', // the assistant: phase A only (chatbot-rag-phase tests)
      'application/document/list-documents.usecase.ts', // the folder listing of the document screens and the Telegram tool (names, never content)
      'application/document/generate-document-upload-url.usecase.ts', // the name-exists check before an upload
      'infrastructure/storage/pdf-text.ts', // reads the text sidecar of a PDF the assistant already chose (phase A keys only)
      'infrastructure/tts/tts-cache.ts', // the speech cache
    ])
    const callers = files.filter((file) => /\.(listDocuments|getDocumentContent)\(/.test(code(file))).filter((file) => !MAY_LIST_OR_READ.has(file))
    expect(callers).toEqual([])
    // The same for the other two ways to pull the bytes of a stored object into a process: the store's `download` (the lifecycle service hashes
    // what it copies and publishes) and `readPdfText` (the chatbot route hands it to the assistant; pdf-text defines it).
    const pull = (pattern: RegExp, allowed: string[]) => files.filter((file) => pattern.test(code(file))).filter((file) => !allowed.includes(file))
    expect(pull(/\.download\(/, ['application/document/document-lifecycle.service.ts'])).toEqual([])
    expect(pull(/\breadPdfText\(/, ['app/api/chatbot/route.ts', 'infrastructure/storage/pdf-text.ts'])).toEqual([])
  })
})
