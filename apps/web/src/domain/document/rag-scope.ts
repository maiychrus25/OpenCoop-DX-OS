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
  return levelAdmitted(candidate.level, reader.audience, isDocumentStaff(reader.role))
}

/** The level part of the gate, shared by the catalogue and the flat files: PUBLIC, or INTERNAL for the own model and staff; nothing else. */
export function levelAdmitted(level: DocumentLevel | null, audience: RagAudience, internalAllowed: boolean): boolean {
  if (level === 'PUBLIC') return true
  return level === 'INTERNAL' && audience === 'local_model' && internalAllowed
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

/**
 * An independent check on what a phase change would add: `candidates` are ALL published, AI-allowed documents of Areas and Resources,
 * before the level filter. A SECRET document that is still published with the assistant allowed is a mistake somebody must fix first,
 * so the change is refused (the id of the first one is returned). CONFIDENTIAL, which is also what an unlabelled document is, stays out
 * of the scope by the gate and does not block.
 */
export function enteringProblem(candidates: RagDifferenceEntry[]): string | null {
  return candidates.find((entry) => entry.level === 'SECRET')?.id ?? null
}
