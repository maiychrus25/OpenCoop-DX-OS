// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { canSignDocument, DOCUMENT_LEVELS, levelOf, type DocumentAudience, type DocumentLevel } from '@/domain/document/document-classification'

/**
 * What decides the level of a document. A managed document (a row of core.documents) carries its own `classification`; a file
 * that is not managed keeps its label in core.document_labels, and without one it is CONFIDENTIAL (`levelOf`).
 */
export type LevelSubject =
  | { managed: true; classification: DocumentLevel | null | undefined }
  | { managed: false; key: string; label?: DocumentLevel | null }

/**
 * The one rule for the level of a document: signing, listing, the assistant and the chat tools all ask here, so no reader
 * decides a level in its own way. No classification is CONFIDENTIAL, never a lower level by default (PO decision 2026-12-04 item 12).
 */
export function effectiveDocumentLevel(subject: LevelSubject): DocumentLevel {
  return subject.managed ? subject.classification ?? 'CONFIDENTIAL' : levelOf(subject.key, subject.label)
}

/** The stricter (higher) of two levels. */
export function stricterLevel(a: DocumentLevel, b: DocumentLevel): DocumentLevel {
  return DOCUMENT_LEVELS.indexOf(a) >= DOCUMENT_LEVELS.indexOf(b) ? a : b
}

/**
 * The level of a flat file that may have been adopted into a managed document: the STRICTER of its own level (label or default) and
 * the classification of the document that holds its copy, so adopting never makes the old key easier to read, whichever way the
 * document is classified later. Signing and the assistant both ask here.
 */
export function effectiveFlatLevel(key: string, label: DocumentLevel | null | undefined, adoptedClassification?: DocumentLevel | null): DocumentLevel {
  const own = effectiveDocumentLevel({ managed: false, key, label })
  return adoptedClassification ? stricterLevel(own, adoptedClassification) : own
}

/** Whether `next` is a lower (less strict) level than `current`. */
export function isLowerLevel(next: DocumentLevel, current: DocumentLevel): boolean {
  return DOCUMENT_LEVELS.indexOf(next) < DOCUMENT_LEVELS.indexOf(current)
}

/** SECRET is never published; every other level may be. */
export function isPublishableLevel(level: DocumentLevel): boolean {
  return level !== 'SECRET'
}

/** The level of a document adopted from a seed template (path and sha256 match). */
export const SEED_TEMPLATE_LEVEL: DocumentLevel = 'INTERNAL'

/** The levels `audience` may sign, for a query that must filter by level in SQL: the list comes from the rule, never written in the query. */
export function levelsSignableBy(audience: DocumentAudience): DocumentLevel[] {
  return DOCUMENT_LEVELS.filter((level) => canSignDocument(level, audience))
}
