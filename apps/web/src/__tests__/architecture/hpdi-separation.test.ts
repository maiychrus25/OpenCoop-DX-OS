// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import fs from 'fs'
import path from 'path'

const SRC = path.resolve(__dirname, '../..')
const read = (relative: string) => fs.readFileSync(path.join(SRC, relative), 'utf8')
const importsOf = (source: string) => Array.from(source.matchAll(/from\s+['"]([^'"]+)['"]/g), match => match[1])
const LEGACY_HPDI = /hpdi-maturity|hpdi-data|PrismaHpdiSource|vitality/i
const MINI_HPDI = /assessment\/|hpdi-mini/i

const assessmentFiles = [
  ...fs
    .readdirSync(path.join(SRC, 'components/features/assessment'))
    .filter(name => /\.(tsx?|css)$/.test(name))
    .map(name => `components/features/assessment/${name}`),
  'domain/hpdi/hpdi-mini-assessment.ts',
]

// The legacy tea H-P-D-I chain: none of its files may depend on the HPDI-Mini screens or data.
const legacyFiles = ['components/features/board/HpdiMaturityCard.tsx', 'lib/board/hpdi-data.ts', 'domain/hpdi/hpdi-maturity.ts', 'infrastructure/db/hpdi/PrismaHpdiSource.ts']

describe('HPDI-Mini and the legacy tea HPDI card stay separate', () => {
  it('the assessment screens import neither the legacy H-P-D-I data nor Vitality', () => {
    expect(assessmentFiles.length).toBeGreaterThan(0)
    for (const file of assessmentFiles.filter(name => name.endsWith('.tsx') || name.endsWith('.ts'))) {
      const bad = importsOf(read(file)).filter(target => LEGACY_HPDI.test(target))
      expect({ file, bad }).toEqual({ file, bad: [] })
    }
  })

  it('the legacy H-P-D-I files do not import the HPDI-Mini screens or data', () => {
    for (const file of legacyFiles) {
      const bad = importsOf(read(file)).filter(target => MINI_HPDI.test(target))
      expect({ file, bad }).toEqual({ file, bad: [] })
    }
  })
})
