/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { DocumentLevel } from '@/domain/document/document-classification'
import type { DocumentZone } from '@/domain/document/document-lifecycle'
import { countFlatFilesReadInA, enteringProblem, inRagScope, isAdjacentPhase, ragDifference, RAG_PHASES, type RagAudience, type RagCandidate } from '@/domain/document/rag-scope'

const doc = (over: Partial<RagCandidate> = {}): RagCandidate => ({ zone: 'RESOURCES', level: 'INTERNAL', published: true, aiAllowed: true, ...over })
const read = (role: string, audience: RagAudience = 'local_model') => ({ role, audience })

describe('inRagScope (design 4.6)', () => {
  test.each<[DocumentZone | null, boolean]>([['AREAS', true], ['RESOURCES', true], ['PROJECTS', false], ['ARCHIVES', false], [null, false]])('zone %s: in scope %s', (zone, expected) => {
    expect(inRagScope(doc({ zone }), read('manager'))).toBe(expected)
  })

  test.each<[DocumentLevel | null, string, RagAudience, boolean]>([
    ['PUBLIC', 'manager', 'local_model', true],
    ['PUBLIC', 'officer', 'local_model', true],
    ['PUBLIC', 'accountant', 'local_model', true],
    ['PUBLIC', 'manager', 'external_model', true],
    ['INTERNAL', 'manager', 'local_model', true],
    ['INTERNAL', 'officer', 'local_model', true],
    ['INTERNAL', 'accountant', 'local_model', false],
    ['INTERNAL', 'farmer', 'local_model', false],
    ['INTERNAL', 'manager', 'external_model', false],
    ['CONFIDENTIAL', 'manager', 'local_model', false],
    ['CONFIDENTIAL', 'manager', 'external_model', false],
    ['SECRET', 'manager', 'local_model', false],
    ['SECRET', 'manager', 'external_model', false],
    [null, 'manager', 'local_model', false],
    [null, 'officer', 'external_model', false],
  ])('level %s, role %s, %s: in scope %s', (level, role, audience, expected) => {
    expect(inRagScope(doc({ level }), read(role, audience))).toBe(expected)
  })

  test('unlabelled is never in scope, in any zone, for any reader', () => {
    for (const zone of ['AREAS', 'RESOURCES'] as const) for (const role of ['manager', 'officer', 'accountant', 'farmer']) for (const audience of ['local_model', 'external_model'] as const) {
      expect(inRagScope(doc({ zone, level: null }), read(role, audience))).toBe(false)
    }
  })

  test('SECRET is never in scope, whatever else is true of it', () => {
    for (const role of ['manager', 'officer']) for (const audience of ['local_model', 'external_model'] as const) {
      expect(inRagScope(doc({ level: 'SECRET', aiAllowed: true, published: true }), read(role, audience))).toBe(false)
    }
  })

  test('a document that opted out, or that is not published, is out', () => {
    expect(inRagScope(doc({ aiAllowed: false }), read('manager'))).toBe(false)
    expect(inRagScope(doc({ published: false }), read('manager'))).toBe(false)
    expect(inRagScope(doc({ level: 'PUBLIC', aiAllowed: false }), read('manager', 'external_model'))).toBe(false)
  })
})

describe('phase steps and differences', () => {
  test('one step at a time, forward and back', () => {
    const allowed = RAG_PHASES.flatMap((from) => RAG_PHASES.filter((to) => isAdjacentPhase(from, to)).map((to) => `${from}${to}`))
    expect(allowed.sort()).toEqual(['AB', 'BA', 'BC', 'CB'])
  })

  const inScope = [{ id: 'd2', level: 'INTERNAL' as const }, { id: 'd1', level: 'PUBLIC' as const }]
  test('A to B: the catalogue enters and the flat files phase A reads leave; B to C changes nothing about flat files', () => {
    expect(ragDifference('A', 'B', inScope, 7)).toEqual({ from: 'A', to: 'B', entering: [inScope[1], inScope[0]], leaving: [], legacy_files_entering: 0, legacy_files_leaving: 7 })
    expect(ragDifference('B', 'C', inScope, 7)).toEqual({ from: 'B', to: 'C', entering: [], leaving: [], legacy_files_leaving: 0, legacy_files_entering: 0 })
  })
  test('back: C to B changes nothing; B to A takes the catalogue out and the flat files come back', () => {
    expect(ragDifference('C', 'B', inScope, 7)).toMatchObject({ legacy_files_entering: 0, legacy_files_leaving: 0, entering: [], leaving: [] })
    expect(ragDifference('B', 'A', inScope, 7)).toMatchObject({ leaving: [inScope[1], inScope[0]], entering: [], legacy_files_entering: 7, legacy_files_leaving: 0 })
  })
  describe('countFlatFilesReadInA: the labelled flat files phase A reads, after the stricter level of an adopting document', () => {
    const label = (key: string, classification: DocumentLevel) => ({ object_key: `para/TC/${key}`, classification })
    const labels = [
      label('Resources/a/open.md', 'PUBLIC'), // counted: PUBLIC, nobody adopted it
      label('Areas/a/internal.md', 'INTERNAL'), // counted
      label('Resources/a/into-confidential.md', 'PUBLIC'), // not counted: adopted into a CONFIDENTIAL document, the stricter level
      label('Resources/a/into-public.md', 'PUBLIC'), // counted: adopted into a PUBLIC document
      label('Resources/a/into-internal.md', 'PUBLIC'), // counted: the stricter of PUBLIC and INTERNAL is INTERNAL, still read by the own model
      label('Resources/a/secret.md', 'SECRET'), // not counted
      label('Projects/a/p.md', 'PUBLIC'), // not counted: Projects
      label('Areas/Journal/j.md', 'PUBLIC'), // not counted: system folder
    ]
    const adopted = new Map<string, DocumentLevel>([
      ['para/TC/Resources/a/into-confidential.md', 'CONFIDENTIAL'], ['para/TC/Resources/a/into-public.md', 'PUBLIC'], ['para/TC/Resources/a/into-internal.md', 'INTERNAL'],
    ])
    test('counts 4 of the 8', () => expect(countFlatFilesReadInA(labels, adopted, 'TC')).toBe(4))
    test('nothing adopted: the confidential adoption no longer hides its file', () => expect(countFlatFilesReadInA(labels, new Map(), 'TC')).toBe(5))
  })
  describe('enteringProblem looks at the levels that enter, and only on a step that adds scope', () => {
    const levels = new Map<string, DocumentLevel>([['a', 'PUBLIC'], ['b', 'INTERNAL'], ['c', 'CONFIDENTIAL'], ['s', 'SECRET']])
    test('A to B: refused unless every entering document is PUBLIC or INTERNAL (a missing one is refused too)', () => {
      expect(enteringProblem('A', 'B', ['a', 'b'], levels)).toBeNull()
      expect(enteringProblem('A', 'B', ['a', 'c'], levels)).toBe('c')
      expect(enteringProblem('A', 'B', ['s'], levels)).toBe('s')
      expect(enteringProblem('A', 'B', ['gone'], levels)).toBe('gone')
    })
    test('B to A, B to C and C to B add no managed document: never refused, whatever the levels', () => {
      expect(enteringProblem('B', 'A', ['s', 'c'], levels)).toBeNull()
      expect(enteringProblem('B', 'C', ['s'], levels)).toBeNull()
      expect(enteringProblem('C', 'B', ['s'], levels)).toBeNull()
    })
  })
})
