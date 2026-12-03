// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

export const DOCUMENT_LEVELS = ['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'SECRET'] as const
export type DocumentLevel = typeof DOCUMENT_LEVELS[number]

/**
 * The classification policy applies at the caller's discretion. An explicit label overrides the default.
 * PUBLIC under `Certificates/` is a reading default, not a permission to publish: nothing may treat it as consent to expose the file.
 */
export function levelOf(key: string, label?: DocumentLevel | null): DocumentLevel {
  return label ?? (/^(?:para\/[^/]+\/)?Certificates\//.test(key) ? 'PUBLIC' : 'CONFIDENTIAL')
}

/** The text extracted from a PDF has the same classification as its source. */
export function documentLabelKey(key: string): string {
  return key.endsWith('.pdf.txt') ? key.slice(0, -4) : key
}

/** Who a signed download URL is for: anyone without a login, a signed-in member of the HTX, or its manager. */
export type DocumentAudience = 'public' | 'member' | 'manager'

const HIGHEST_LEVEL: Record<DocumentAudience, DocumentLevel> = { public: 'PUBLIC', member: 'CONFIDENTIAL', manager: 'SECRET' }

/** The one rule every route that signs a download URL applies when classification is on. */
export function canSignDocument(level: DocumentLevel, audience: DocumentAudience): boolean {
  return DOCUMENT_LEVELS.indexOf(level) <= DOCUMENT_LEVELS.indexOf(HIGHEST_LEVEL[audience])
}
