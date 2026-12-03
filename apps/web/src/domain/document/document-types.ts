// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { APP_FILE_TYPES } from '@/lib/api/app-files'

/**
 * The content types a document upload may declare. Active content (HTML, SVG, XML, scripts) is left out because a stored file
 * can be opened inline from the storage host. `application/octet-stream` is what a browser sends for an unknown extension and
 * is not rendered inline. The project owner may change this list.
 */
export const DOCUMENT_TYPES: readonly string[] = [
  ...APP_FILE_TYPES,
  'text/plain',
  'text/markdown',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/x-directory',
  'application/octet-stream',
]

export function isAllowedDocumentType(type: string): boolean {
  return DOCUMENT_TYPES.includes(type)
}
