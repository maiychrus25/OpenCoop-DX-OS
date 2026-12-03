// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { DocumentLevel } from '@/domain/document/document-classification'
import { isDocumentStaff, type DocumentZone } from '@/domain/document/document-lifecycle'

/** A: the flat files, as before. B: the catalogue and the labelled flat files that are not adopted. C: the catalogue only. */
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
  if (candidate.level === 'PUBLIC') return true
  if (candidate.level === 'INTERNAL') return reader.audience === 'local_model' && isDocumentStaff(reader.role)
  return false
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

/** The difference of a step, from the managed documents in scope (for the cooperative's own model, manager reading) and the count of labelled flat files. */
export function ragDifference(from: RagPhase, to: RagPhase, managedInScope: RagDifferenceEntry[], legacyLabelledFiles: number): RagDifference {
  const managedReadIn = (phase: RagPhase) => phase !== 'A'
  const legacyReadIn = (phase: RagPhase) => phase !== 'C'
  const sorted = (entries: RagDifferenceEntry[]) => [...entries].sort((a, b) => a.id.localeCompare(b.id))
  return {
    from,
    to,
    entering: !managedReadIn(from) && managedReadIn(to) ? sorted(managedInScope) : [],
    leaving: managedReadIn(from) && !managedReadIn(to) ? sorted(managedInScope) : [],
    legacy_files_entering: !legacyReadIn(from) && legacyReadIn(to) ? legacyLabelledFiles : 0,
    legacy_files_leaving: legacyReadIn(from) && !legacyReadIn(to) ? legacyLabelledFiles : 0,
  }
}

/** Nothing unlabelled or above INTERNAL may enter (design 4.6): the approval refuses when a difference says otherwise. */
export function enteringProblem(difference: RagDifference): string | null {
  const bad = difference.entering.find((entry) => entry.level !== 'PUBLIC' && entry.level !== 'INTERNAL')
  return bad ? bad.id : null
}
