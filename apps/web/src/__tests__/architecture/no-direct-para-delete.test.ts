/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

const REPO_ROOT = path.resolve(__dirname, '../../../../..')
const SCAN_ROOTS = ['apps/web/src', 'platform'] as const
const SKIP_DIRS = new Set(['__tests__', 'tests', 'node_modules', '.next', '__pycache__', '.venv', '.pytest_cache'])
const CODE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py'])

/**
 * WP07-01 H-3: Raw S3/MinIO object deletion calls are forbidden outside explicitly
 * allowlisted governed storage adapters and lifecycle/quarantine services.
 */
const RAW_DELETE_PATTERNS: readonly RegExp[] = [
  /\bDeleteObjectCommand\b/,
  /\bDeleteObjectsCommand\b/,
  /\.removeObject\s*\(/,
  /\.removeObjects\s*\(/,
  /\.remove_object\s*\(/,
  /\.remove_objects\s*\(/,
]

const ALLOWLIST: Record<string, string> = {
  'apps/web/src/infrastructure/storage/minio-document.adapter.ts':
    'Governed MinIO document storage adapter implementing DocumentStoragePort.deleteDocument',
  'platform/scanner/dxos_scanner/scanner.py':
    'Malware quarantine worker removing flagged source object only after copying to dxos-quarantine (WP07-01 H-3)',
  'platform/dataops/dxos_dataops/lifecycle.py':
    'Telemetry Parquet export lifecycle service cleaning up failed or interrupted lake uploads',
}

function collectSourceFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  const files: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...collectSourceFiles(full))
    } else if (CODE_EXTENSIONS.has(path.extname(entry.name)) && !/\.test\.[tj]sx?$/.test(entry.name)) {
      files.push(full)
    }
  }
  return files
}

function stripTsComments(source: string): string {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, source)
  const parts: string[] = []
  let token = scanner.scan()
  while (token !== ts.SyntaxKind.EndOfFileToken) {
    if (
      token === ts.SyntaxKind.SingleLineCommentTrivia ||
      token === ts.SyntaxKind.MultiLineCommentTrivia
    ) {
      parts.push(' ')
    } else {
      parts.push(scanner.getTokenText())
    }
    token = scanner.scan()
  }
  return parts.join('')
}

function stripPythonComments(source: string): string {
  return source
    .split('\n')
    .map((line) => line.replace(/#.*$/, ''))
    .join('\n')
}

export function findRawObjectDeletes(source: string, fileName: string): string[] {
  const ext = path.extname(fileName)
  const sanitized =
    ext === '.py' ? stripPythonComments(source) : stripTsComments(source)
  const hits: string[] = []
  for (const pattern of RAW_DELETE_PATTERNS) {
    const match = sanitized.match(pattern)
    if (match) hits.push(match[0])
  }
  return hits
}

describe('WP07-01 H-3: no direct PARA/S3 object deletion', () => {
  const scanned = SCAN_ROOTS.flatMap((root) => collectSourceFiles(path.join(REPO_ROOT, root)))

  test('scans both apps/web/src and platform source trees', () => {
    const rels = scanned.map((file) => path.relative(REPO_ROOT, file).split(path.sep).join('/'))
    expect(rels.some((file) => file.startsWith('apps/web/src/'))).toBe(true)
    expect(rels.some((file) => file.startsWith('platform/'))).toBe(true)
    expect(rels.length).toBeGreaterThan(300)
  })

  test('detector flags unallowlisted raw deletes and ignores comments', () => {
    expect(findRawObjectDeletes('await s3.send(new DeleteObjectCommand({}))', 'route.ts')).toContain(
      'DeleteObjectCommand',
    )
    expect(findRawObjectDeletes('await client.removeObject(bucket, key)', 'helper.ts')).toEqual([
      '.removeObject(',
    ])
    expect(findRawObjectDeletes('s3.remove_object(bucket, key)', 'worker.py')).toEqual([
      '.remove_object(',
    ])
    expect(findRawObjectDeletes('// client.removeObject(bucket, key)', 'helper.ts')).toEqual([])
    expect(findRawObjectDeletes('# s3.remove_object(bucket, key)', 'worker.py')).toEqual([])
  })

  test('no raw S3/MinIO delete call exists outside the documented allowlist', () => {
    const violations: string[] = []
    const allowlistedHits: string[] = []

    for (const file of scanned) {
      const rel = path.relative(REPO_ROOT, file).split(path.sep).join('/')
      const hits = findRawObjectDeletes(fs.readFileSync(file, 'utf8'), file)
      if (hits.length === 0) continue
      if (Object.prototype.hasOwnProperty.call(ALLOWLIST, rel)) {
        allowlistedHits.push(rel)
      } else {
        violations.push(`${rel}: ${hits.join(', ')}`)
      }
    }

    expect(violations).toEqual([])
    expect(allowlistedHits.sort()).toEqual(Object.keys(ALLOWLIST).sort())
  })

  test('every allowlist entry states a concrete justification', () => {
    for (const reason of Object.values(ALLOWLIST)) {
      expect(reason.length).toBeGreaterThan(20)
    }
  })
})
