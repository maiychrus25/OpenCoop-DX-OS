// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

export const DOCUMENT_LEVELS = ['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'SECRET'] as const
export type DocumentLevel = typeof DOCUMENT_LEVELS[number]

/** The classification policy applies at the caller's discretion. An explicit label overrides the default. */
export function levelOf(key: string, label?: DocumentLevel | null): DocumentLevel {
  return label ?? (/^(?:para\/[^/]+\/)?Certificates\//.test(key) ? 'PUBLIC' : 'CONFIDENTIAL')
}

/** The text extracted from a PDF has the same classification as its source. */
export function documentLabelKey(key: string): string {
  return key.endsWith('.pdf.txt') ? key.slice(0, -4) : key
}
