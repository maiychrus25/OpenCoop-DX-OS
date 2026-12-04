// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { DOCUMENT_LEVELS, type DocumentLevel } from '@/domain/document/document-classification'
import { isDocumentStaff, zoneOfKey, type DocumentZone } from '@/domain/document/document-lifecycle'
import { effectiveFlatLevel } from '@/domain/document/effective-level'

/** A: the flat files, as before the lifecycle. B and C: the catalogue only (published, effective versions); a flat file enters only by being adopted into a document and published. */
export const RAG_PHASES = ['A', 'B', 'C'] as const
export type RagPhase = (typeof RAG_PHASES)[number]

/** Who reads the passages: the cooperative's own model, or an outside one (on only with DXOS_EXTERNAL_LLM and a key). */
export type RagAudience = 'local_model' | 'external_model'

/** What the gate needs to know about one document, whether it is managed or a labelled flat file. */
export interface RagCandidate {
  /** The zone (a system folder is `null`). */
  zone: DocumentZone | null
  /** `null` is an unlabelled flat file: it is never in scope, whatever its folder. */
  level: DocumentLevel | null
  /** A managed document must be ACTIVE and have an effective version; a flat file is always `true` here. */
  published: boolean
  aiAllowed: boolean
}

/** The phase moves one step at a time (the same rule as the CHECK in the database). */
export function isAdjacentPhase(from: RagPhase, to: RagPhase): boolean {
  return (from === 'A' && to === 'B') || (from === 'B' && (to === 'A' || to === 'C')) || (from === 'C' && to === 'B')
}

/**
 * The single gate of what the assistant may read (design 4.6). Only Areas and Resources; never Projects, Archives or a system folder;
 * never unlabelled, CONFIDENTIAL or SECRET; PUBLIC for everyone, INTERNAL only for the cooperative's own model and only for
 * manager and officer; an outside model gets PUBLIC alone. A document that opted out (`ai_allowed` false) or is not published is out.
 */
export function inRagScope(candidate: RagCandidate, reader: { role: string; audience: RagAudience }): boolean {
  if (candidate.zone !== 'AREAS' && candidate.zone !== 'RESOURCES') return false
  if (!candidate.published || !candidate.aiAllowed) return false
  return levelAdmitted(candidate.level, reader.audience, isDocumentStaff(reader.role))
}

/** The level part of the gate, shared by the catalogue and the flat files: PUBLIC, or INTERNAL for the own model and staff; nothing else. */
export function levelAdmitted(level: DocumentLevel | null, audience: RagAudience, internalAllowed: boolean): boolean {
  if (level === 'PUBLIC') return true
  return level === 'INTERNAL' && audience === 'local_model' && internalAllowed
}

/** The levels the gate admits for a reader, for a query that must filter by level in SQL. */
export function ragAdmittedLevels(audience: RagAudience, internalAllowed: boolean): DocumentLevel[] {
  return DOCUMENT_LEVELS.filter((level) => levelAdmitted(level, audience, internalAllowed))
}

/**
 * How many labelled flat files phase A reads, for a manager with the cooperative's own model: in Areas or Resources (a system folder is no zone),
 * and still admitted at the stricter level of the label and the document that adopted the file. An upper bound, see the port.
 */
export function countFlatFilesReadInA(labels: { object_key: string; classification: DocumentLevel }[], adopted: ReadonlyMap<string, DocumentLevel>, htxCode: string): number {
  return labels.filter((label) => {
    const zone = zoneOfKey(label.object_key, htxCode)
    return (zone === 'AREAS' || zone === 'RESOURCES') && levelAdmitted(effectiveFlatLevel(label.object_key, label.classification, adopted.get(label.object_key)), 'local_model', true)
  }).length
}

export interface RagDifferenceEntry { id: string; level: DocumentLevel }

/** What a phase change would add to or take out of the assistant's reach: managed documents by id and level, and a count of flat files. */
export interface RagDifference {
  from: RagPhase
  to: RagPhase
  entering: RagDifferenceEntry[]
  leaving: RagDifferenceEntry[]
  legacy_files_entering: number
  legacy_files_leaving: number
}

/**
 * The difference of a step, from the managed documents in scope (for the cooperative's own model, manager reading) and the count of flat
 * files that phase A reads. Those files leave on A to B and come back on B to A; B and C never read a flat file.
 */
export function ragDifference(from: RagPhase, to: RagPhase, managedInScope: RagDifferenceEntry[], flatFilesReadInA: number): RagDifference {
  const managedReadIn = (phase: RagPhase) => phase !== 'A'
  const legacyReadIn = (phase: RagPhase) => phase === 'A'
  const sorted = (entries: RagDifferenceEntry[]) => [...entries].sort((a, b) => a.id.localeCompare(b.id))
  return {
    from,
    to,
    entering: !managedReadIn(from) && managedReadIn(to) ? sorted(managedInScope) : [],
    leaving: managedReadIn(from) && !managedReadIn(to) ? sorted(managedInScope) : [],
    legacy_files_entering: !legacyReadIn(from) && legacyReadIn(to) ? flatFilesReadInA : 0,
    legacy_files_leaving: legacyReadIn(from) && !legacyReadIn(to) ? flatFilesReadInA : 0,
  }
}

/** Only A to B ADDS managed documents to the reading scope. B to C removes nothing and adds nothing (both read the catalogue only); B to A is the rollback to the flat reading that phase A always had, and C to B changes nothing. */
export function addsReadingScope(from: RagPhase, to: RagPhase): boolean {
  return from === 'A' && to === 'B'
}

/**
 * The independent check on a step that adds scope: `levels` are the levels of the documents that enter, read again from the database in the
 * transaction that approves, and every one must still be PUBLIC or INTERNAL (what the gate admits at most). Returns the id of the first that
 * is not, or is missing. A step that only removes scope is never refused here.
 */
export function enteringProblem(from: RagPhase, to: RagPhase, enteringIds: string[], levels: ReadonlyMap<string, DocumentLevel>): string | null {
  if (!addsReadingScope(from, to)) return null
  return enteringIds.find((id) => !levelAdmitted(levels.get(id) ?? null, 'local_model', true)) ?? null
}
